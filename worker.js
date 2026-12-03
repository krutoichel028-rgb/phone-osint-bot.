export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/webhook") {
      if (env.TELEGRAM_SECRET) {
        const secret = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
        if (secret !== env.TELEGRAM_SECRET) {
          return new Response("Forbidden", { status: 403 });
        }
      }

      const update = await request.json();
      ctx.waitUntil(handleUpdate(update, env));
      return new Response("ok");
    }

    return new Response("Phone OSINT bot is running", { status: 200 });
  }
};

async function handleUpdate(update, env) {
  const msg = update.message;
  if (!msg || !msg.text) return;

  const chatId = msg.chat.id;
  const text = msg.text.trim();

  if (text === "/start" || text === "/help") {
    await sendMessage(env, chatId,
      "Отправь номер в формате +380501234567 или +79161234567.\n" +
      "Или командой: /check +380501234567\n\n" +
      "Бот покажет страну, оператора и найдёт упоминания в DuckDuckGo."
    );
    return;
  }

  let number = text;
  if (text.startsWith("/check")) {
    number = text.replace("/check", "").trim();
  }

  const norm = normalizePhone(number);
  if (!norm.valid) {
    await sendMessage(env, chatId,
      "Номер не распознан. Введи в международном формате:\n" +
      "Украина: +380XXXXXXXXX\nРоссия: +7XXXXXXXXXX"
    );
    return;
  }

  const infoText =
    "Номер: " + norm.e164 + "\n" +
    "Страна: " + norm.country + "\n" +
    "Оператор: " + norm.operator + "\n" +
    "Тип: " + norm.type + "\n\n" +
    "Ищу упоминания...";

  await sendMessage(env, chatId, infoText);

  const queries = [norm.e164, norm.digits, norm.digits.replace(/^7/, "8")];
  const all = [];

  for (const q of queries) {
    const res = await searchDDG(q);
    for (const r of res) all.push(r);
  }

  const seen = new Set();
  const uniq = [];
  for (const r of all) {
    if (r.href && !seen.has(r.href)) {
      seen.add(r.href);
      uniq.push(r);
    }
  }

  if (uniq.length === 0) {
    await sendMessage(env, chatId, "Ничего не найдено. Попробуй позже или другой формат номера.");
    return;
  }

  let out = "Результаты поиска:\n\n";
  uniq.slice(0, 12).forEach((r, i) => {
    out += (i + 1) + ". " + r.title + "\n" + r.href + "\n\n";
  });

  await sendMessage(env, chatId, out.slice(0, 4000));
}

function normalizePhone(input) {
  let digits = String(input).replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  if (digits.startsWith("00")) digits = digits.slice(2);

  if (/^0\d{9}$/.test(digits)) digits = "380" + digits.slice(1);
  if (/^8\d{10}$/.test(digits)) digits = "7" + digits.slice(1);
  if (/^9\d{9}$/.test(digits)) digits = "7" + digits;

  const e164 = "+" + digits;

  let country = "Неизвестно";
  let operator = "—";
  let type = "Неизвестно";
  let valid = false;

  if (digits.startsWith("380") && digits.length === 12) {
    country = "Украина";
    type = "Мобильный/стационарный";
    operator = uaOperator(digits.slice(3, 5));
    valid = true;
  } else if (digits.startsWith("7") && digits.length === 11) {
    country = "Россия";
    type = "Мобильный/стационарный";
    operator = ruOperator(digits.slice(1, 4));
    valid = true;
  }

  return { valid, e164, digits, country, operator, type };
}

function uaOperator(prefix) {
  const map = {
    "50": "Vodafone", "66": "Vodafone", "95": "Vodafone", "99": "Vodafone",
    "67": "Kyivstar", "68": "Kyivstar", "96": "Kyivstar", "97": "Kyivstar", "98": "Kyivstar",
    "63": "lifecell", "73": "lifecell", "93": "lifecell",
    "91": "TriMob", "92": "PEOPLEnet"
  };
  return map[prefix] || "—";
}

function ruOperator(prefix) {
  const map = {
    "900": "Tele2", "901": "Tele2", "902": "Tele2", "950": "Tele2", "951": "Tele2",
    "952": "Tele2", "953": "Tele2", "955": "Tele2", "956": "Tele2", "958": "Tele2",
    "903": "MTS", "904": "MTS", "905": "MTS", "906": "MTS", "908": "MTS", "909": "MTS",
    "910": "MTS", "911": "MTS", "912": "MTS", "913": "MTS", "914": "MTS", "915": "MTS",
    "916": "MTS", "917": "MTS", "918": "MTS", "919": "MTS", "930": "MTS", "931": "MTS",
    "932": "MTS", "933": "MTS", "934": "MTS", "936": "MTS", "937": "MTS", "938": "MTS",
    "939": "MTS", "977": "MTS", "978": "MTS", "999": "MTS",
    "920": "MegaFon", "921": "MegaFon", "922": "MegaFon", "923": "MegaFon", "924": "MegaFon",
    "925": "MegaFon", "926": "MegaFon", "927": "MegaFon", "928": "MegaFon", "929": "MegaFon",
    "980": "MegaFon", "981": "MegaFon", "982": "MegaFon", "983": "MegaFon", "984": "MegaFon",
    "985": "MegaFon", "986": "MegaFon", "987": "MegaFon", "988": "MegaFon", "989": "MegaFon",
    "960": "Beeline", "961": "Beeline", "962": "Beeline", "963": "Beeline", "964": "Beeline",
    "965": "Beeline", "966": "Beeline", "967": "Beeline", "968": "Beeline", "969": "Beeline"
  };
  return map[prefix] || "—";
}

async function searchDDG(query) {
  try {
    const url = "https://html.duckduckgo.com/html/?q=" + encodeURIComponent(query);
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36",
        "Accept-Language": "ru,en;q=0.9"
      }
    });

    const html = await res.text();
    const results = [];
    const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>(.*?)<\/a>/g;
    let m;

    while ((m = re.exec(html)) && results.length < 10) {
      const href = cleanDdgHref(m[1]);
      const title = stripHtml(m[2]);
      if (href) results.push({ title, href });
    }

    return results;
  } catch (e) {
    return [];
  }
}

function cleanDdgHref(href) {
  href = href.replace(/&amp;/g, "&");
  if (href.includes("uddg=")) {
    const m = href.match(/uddg=([^&]+)/);
    if (m) return decodeURIComponent(m[1]);
  }
  if (href.startsWith("//")) return "https:" + href;
  return href;
}

function stripHtml(s) {
  return s
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .trim();
}

async function sendMessage(env, chatId, text) {
  await fetch("https://api.telegram.org/bot" + env.BOT_TOKEN + "/sendMessage", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text: text,
      disable_web_page_preview: true
    })
  });
      }
