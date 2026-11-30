const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_ITEMS = 24;
const FEED_TIMEOUT_MS = 5000;
const publisherFeeds = [
  "https://www.newsis.com/RSS/economy.xml",
  "https://www.newsis.com/RSS/industry.xml"
];

let cachedAt = 0;
let cachedPayload = null;

const queries = [
  { keyword: "청소업체", category: "industry" },
  { keyword: "사무실청소 업체", category: "industry" },
  { keyword: "상가청소 업체", category: "industry" },
  { keyword: "병원청소 업체", category: "industry" },
  { keyword: "입주청소", category: "industry" },
  { keyword: "건물 청소 관리", category: "facility" },
  { keyword: "청소 위생관리", category: "facility" },
  { keyword: "시설관리 청소", category: "facility" },
  { keyword: "에어컨 청소", category: "aircon" },
  { keyword: "소상공인 지원금 청소업", category: "support" },
  { keyword: "청소업 소상공인 정부지원", category: "support" },
  { keyword: "자영업자 지원금", category: "support" },
  { keyword: "소상공인 정책자금", category: "support" },
  { keyword: "소상공인 고용지원금", category: "support" }
];

const categoryTerms = {
  industry: ["청소", "청소업", "청소업체", "클리닝", "미화", "위생", "방역", "입주청소", "사무실청소", "상가청소", "병원청소"],
  facility: ["청소", "시설관리", "시설 관리", "건물관리", "건물 관리", "위생", "환경정비", "환경 정비", "폐기물", "노후"],
  aircon: ["에어컨", "냉난방", "공조", "실외기", "필터", "냉방"],
  support: ["소상공인", "자영업자", "정책자금", "지원금", "고용지원", "정부지원", "보조금", "대출", "금융지원"]
};

const blockedTerms = [
  "대통령", "연예", "드라마", "배우", "아이돌", "스타벅스 알바생", "알바생에게 벌어진", "100%실화",
  "동생에게 싸주고", "관급공사", "연극영화과", "부모님은요", "스포츠", "야구", "축구"
];

module.exports = async (request, response) => {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Methods", "GET,OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type");
  response.setHeader("Cache-Control", "s-maxage=900, stale-while-revalidate=1800");

  if (request.method === "OPTIONS") {
    response.status(204).end();
    return;
  }

  if (request.method !== "GET") {
    response.status(405).json({ ok: false, message: "GET only" });
    return;
  }

  const refresh = request.query && request.query.refresh === "1";
  const now = Date.now();
  if (!refresh && cachedPayload && now - cachedAt < CACHE_TTL_MS) {
    response.status(200).json({ ...cachedPayload, cached: true });
    return;
  }

  try {
    const feeds = await Promise.allSettled([
      ...publisherFeeds.map(fetchPublisherFeed),
      ...queries.map(fetchFeed)
    ]);
    const items = feeds
      .flatMap((result) => result.status === "fulfilled" ? result.value : [])
      .filter(Boolean);
    const sorted = dedupeAndSort(items);
    const normalized = sorted.slice(0, MAX_ITEMS);
    const recentIllustrated = sorted.find((item) =>
      item.image_url && Date.now() - Date.parse(item.published_at) <= 7 * 86400000
    );
    if (recentIllustrated && !normalized.some((item) => item.image_url)) {
      normalized[normalized.length - 1] = recentIllustrated;
    }
    const payload = {
      ok: true,
      source: "Google News RSS / 언론사 RSS",
      updated_at: new Date().toISOString(),
      items: normalized
    };

    cachedAt = now;
    cachedPayload = payload;
    response.status(200).json(payload);
  } catch (error) {
    response.status(502).json({
      ok: false,
      message: "청소뉴스를 불러오지 못했습니다.",
      detail: error && error.message ? error.message : String(error)
    });
  }
};

async function fetchFeed(query) {
  const keyword = query.keyword || query;
  const url = "https://news.google.com/rss/search?q=" +
    encodeURIComponent(keyword + " when:30d") +
    "&hl=ko&gl=KR&ceid=KR:ko";
  return extractItems(await fetchFeedXml(url), keyword, query.category || "industry");
}

async function fetchPublisherFeed(url) {
  return extractItems(await fetchFeedXml(url), "", "", "뉴시스", url);
}

async function fetchFeedXml(url) {
  const result = await fetch(url, {
    signal: AbortSignal.timeout(FEED_TIMEOUT_MS),
    headers: {
      "User-Agent": "EstimateNote/1.0 (+https://area.happycleaning.co.kr)"
    }
  });
  if (!result.ok) throw new Error("RSS fetch failed: " + result.status);
  return result.text();
}

function extractItems(xml, query, category, publisher, feedUrl) {
  const matches = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];
  return matches.map((itemXml) => {
    const title = cleanText(readTag(itemXml, "title"));
    const rawLink = cleanText(readTag(itemXml, "link"));
    const rawDescription = readTag(itemXml, "description");
    const description = cleanText(rawDescription);
    const pubDate = cleanText(readTag(itemXml, "pubDate"));
    const source = publisher || cleanText(readTag(itemXml, "source"));
    const link = sanitizeLink(rawLink);

    const publishedAt = toIsoDate(pubDate);
    const itemCategory = category || publisherCategory(title, description);
    if (!title || !link || !itemCategory) return null;
    if (publisher && (!publishedAt || Date.now() - Date.parse(publishedAt) > 30 * 86400000)) return null;
    const news = {
      title: trimText(title, 120),
      link,
      source: source || parseSource(title) || "Google News",
      published_at: publishedAt,
      summary: trimText(description, 150),
      keyword: query,
      category: itemCategory,
      image_url: extractThumbnail(itemXml, rawDescription, link, feedUrl)
    };
    return isRelevantNews(news) ? news : null;
  }).filter(Boolean);
}

function publisherCategory(title, description) {
  const text = [title, description].join(" ");
  if (/에어컨\s*(?:청소|세척)|냉난방기\s*(?:청소|세척)/.test(text)) return "aircon";
  if (/소상공인|자영업자|정책자금/.test(text)) return "support";
  if (/미화|시설\s*관리|환경\s*정비/.test(text)) return "facility";
  return /청소\s*(?:업체|용역|서비스)|입주\s*청소|정기\s*청소|사무실\s*청소/.test(text) ? "industry" : "";
}

function tagAttribute(tag, attribute) {
  const pattern = new RegExp("\\s" + attribute + "\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)')", "i");
  const match = tag.match(pattern);
  return match ? decodeXml(match[1] || match[2]) : "";
}

function extractThumbnail(itemXml, description, articleUrl, feedUrl) {
  const media = itemXml.match(/<(?:media:thumbnail|media:content|enclosure)\b[^>]*>/gi) || [];
  const images = description.match(/<img\b[^>]*>/gi) || [];
  const candidates = media.filter((tag) => {
    const type = tagAttribute(tag, "type");
    const medium = tagAttribute(tag, "medium");
    return (!type || type.startsWith("image/")) && (!medium || medium === "image");
  }).map((tag) => tagAttribute(tag, "url"));
  candidates.push(...images.map((tag) => tagAttribute(tag, "data-src") || tagAttribute(tag, "src")));
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const url = new URL(candidate, articleUrl || feedUrl);
      if (url.protocol === "https:" && !url.username && !url.password && url.href.length <= 2048) return url.href;
    } catch {}
  }
  return "";
}

function isRelevantNews(item) {
  const text = normalizeNewsText([item.title, item.summary, item.source].filter(Boolean).join(" "));
  const titleText = normalizeNewsText(item.title || "");
  const summaryText = normalizeNewsText(item.summary || "");
  if (!text) return false;

  if (blockedTerms.some((term) => text.includes(normalizeNewsText(term)))) return false;

  const terms = categoryTerms[item.category] || categoryTerms.industry;
  const hasCategoryTerm = terms.some((term) => text.includes(normalizeNewsText(term)));
  if (!hasCategoryTerm) return false;

  if (item.category === "support") {
    return ["소상공인", "자영업자", "지원금", "정책자금", "고용지원", "정부지원", "보조금", "대출"].some((term) => text.includes(term));
  }

  if (item.category === "aircon") return text.includes("에어컨") || text.includes("냉난방") || text.includes("공조");

  return titleText.includes("청소") ||
    titleText.includes("위생") ||
    titleText.includes("시설관리") ||
    titleText.includes("환경정비") ||
    summaryText.includes("청소") ||
    summaryText.includes("위생") ||
    summaryText.includes("시설관리") ||
    summaryText.includes("환경정비");
}

function normalizeNewsText(value) {
  return String(value || "").toLowerCase().replace(/\s+/g, "");
}

function readTag(xml, tag) {
  const pattern = new RegExp("<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)<\\/" + tag + ">", "i");
  const match = xml.match(pattern);
  return match ? decodeXml(match[1]) : "";
}

function decodeXml(value) {
  return String(value || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'");
}

function cleanText(value) {
  return String(value || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function trimText(value, max) {
  const text = cleanText(value);
  if (text.length <= max) return text;
  return text.slice(0, max - 1).trim() + "…";
}

function sanitizeLink(link) {
  try {
    const url = new URL(link);
    if (!/^https?:$/.test(url.protocol)) return "";
    return url.toString();
  } catch {
    return "";
  }
}

function toIsoDate(value) {
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function parseSource(title) {
  const parts = String(title || "").split(" - ");
  return parts.length > 1 ? parts[parts.length - 1].trim() : "";
}

function dedupeAndSort(items) {
  const byTitle = new Map();
  const byLink = new Map();
  const unique = [];
  for (const item of items) {
    const story = storySignature(item);
    const key = story.title.text;
    const existing = byLink.get(item.link) || byTitle.get(key) ||
      unique.find((entry) => isSameStory(entry.story, story));
    const result = existing || { item, story };
    if (!existing) unique.push(result);
    else if (!existing.item.image_url && item.image_url) existing.item.image_url = item.image_url;
    byTitle.set(key, result);
    byLink.set(item.link, result);
  }
  return unique.map((entry) => entry.item)
    .sort((a, b) => {
      const left = Date.parse(a.published_at || "") || 0;
      const right = Date.parse(b.published_at || "") || 0;
      return right - left;
    });
}

function storySignature(item) {
  const suffix = " - " + item.source;
  const rawTitle = item.title.endsWith(suffix) ? item.title.slice(0, -suffix.length) : item.title;
  const title = rawTitle.replace(/^(?:\s*\[(?:속보|단독|종합)\])+/u, "");
  return {
    title: phraseSignature(title),
    summary: phraseSignature(item.summary),
    numbers: [...title.matchAll(/\d[\d,.]*/g)].map(([number]) => number.replace(/,/g, "")).sort().join("|"),
    time: Date.parse(item.published_at || "")
  };
}

function phraseSignature(value) {
  const text = String(value || "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const grams = new Set();
  for (let i = 0; i <= text.length - 3; i++) grams.add(text.slice(i, i + 3));
  return { text, grams };
}

function phraseSimilarity(left, right) {
  if (!left.grams.size || !right.grams.size) return 0;
  let common = 0;
  for (const gram of left.grams) {
    if (right.grams.has(gram)) common++;
  }
  return (2 * common) / (left.grams.size + right.grams.size);
}

function isSameStory(left, right) {
  if (!Number.isFinite(left.time) || !Number.isFinite(right.time) ||
      Math.abs(left.time - right.time) > 3 * 86400000 || left.numbers !== right.numbers) return false;
  const titleSimilarity = phraseSimilarity(left.title, right.title);
  if (Math.min(left.title.text.length, right.title.text.length) >= 18 && titleSimilarity >= 0.86) return true;
  return titleSimilarity >= 0.45 && Math.min(left.summary.text.length, right.summary.text.length) >= 65 &&
    phraseSimilarity(left.summary, right.summary) >= 0.93;
}
