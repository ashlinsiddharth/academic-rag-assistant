const STOPWORDS = new Set([
  "what",
  "which",
  "where",
  "when",
  "who",
  "whom",
  "whose",
  "why",
  "how",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "am",
  "do",
  "does",
  "did",
  "can",
  "could",
  "will",
  "would",
  "shall",
  "should",
  "may",
  "might",
  "must",
  "have",
  "has",
  "had",
  "the",
  "and",
  "or",
  "but",
  "for",
  "from",
  "with",
  "about",
  "into",
  "over",
  "under",
  "that",
  "this",
  "these",
  "those",
  "your",
  "you",
  "our",
  "their",
  "there",
  "here",
  "any",
  "all",
  "per",
  "than",
  "then",
  "also",
  "only",
]);

export function cleanPassageText(rawText = "") {
  return String(rawText)
    .replace(/---\s*Page\s*\d+\s*---/gi, " ")
    .replace(/\.{4,}/g, " ")
    .replace(/[•▪●]/g, ". ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractQueryKeywords(question = "") {
  const words = String(question)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w));
  return Array.from(new Set(words));
}

function truncateSentence(sentence, maxLen = 210) {
  if (sentence.length <= maxLen) return sentence;
  const sliced = sentence.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > 80 ? sliced.slice(0, lastSpace) : sliced).trim()}...`;
}

function isUsefulSentence(sentence) {
  if (sentence.length < 24) return false;
  // Skip table-of-contents or pure numeric header lines
  const alphaCount = (sentence.match(/[a-zA-Z]/g) || []).length;
  if (alphaCount < 15) return false;
  // Skip truncated leading fragments starting with lowercase/punctuation
  if (/^[a-z,;)\]]/.test(sentence)) return false;
  return true;
}

export function extractStudyKeyPoints(question, sources = [], maxPoints = 4) {
  if (!Array.isArray(sources) || sources.length === 0) return [];

  const keywords = extractQueryKeywords(question);
  const candidates = [];
  const seen = new Set();

  sources.slice(0, 3).forEach((src, srcIndex) => {
    const cleaned = cleanPassageText(src?.text || "");
    if (!cleaned) return;

    const rawSentences = cleaned.split(/(?<=[.!?])\s+/);
    rawSentences.forEach((part) => {
      const trimmed = part.trim();
      if (!isUsefulSentence(trimmed)) return;

      const normalized = trimmed.toLowerCase();
      if (seen.has(normalized)) return;
      seen.add(normalized);

      let relevance = (3 - srcIndex) * 0.4 + (typeof src.score === "number" ? src.score : 0);
      keywords.forEach((kw) => {
        if (normalized.includes(kw)) relevance += 2.0;
      });
      if (/\d+%|\d+\s*(?:days|hours|weeks|credits|percent|pm|am|mb|books)/i.test(trimmed)) {
        relevance += 1.2;
      }

      candidates.push({
        text: truncateSentence(trimmed),
        document: src.document,
        startPage: src.start_page,
        endPage: src.end_page,
        relevance,
        order: srcIndex,
      });
    });
  });

  // Fallback if all extracted sentences started mid-fragment
  if (candidates.length === 0) {
    sources.slice(0, 3).forEach((src, srcIndex) => {
      const cleaned = cleanPassageText(src?.text || "");
      if (!cleaned) return;
      candidates.push({
        text: truncateSentence(cleaned, 190),
        document: src.document,
        startPage: src.start_page,
        endPage: src.end_page,
        relevance: 1 - srcIndex * 0.1,
        order: srcIndex,
      });
    });
  }

  return candidates
    .sort((a, b) => b.relevance - a.relevance || a.order - b.order)
    .slice(0, maxPoints);
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function tokenizeHighlightedText(text, question = "") {
  const keywords = extractQueryKeywords(question).slice(0, 8);
  const patternParts = [
    "\\b\\d+(?:[.:-]\\d+)*(?:%|\\s*(?:AM|PM|am|pm|percent|credits?|days?|hours?|weeks?|months?|years?|books?|MB|KB))?",
    ...keywords.map((kw) => `\\b${escapeRegex(kw)}[a-z]*\\b`),
  ];
  const regex = new RegExp(`(${patternParts.join("|")})`, "gi");

  const segments = [];
  let lastIndex = 0;
  let match = regex.exec(text);

  while (match !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index), bold: false });
    }
    segments.push({ text: match[0], bold: true });
    lastIndex = match.index + match[0].length;
    match = regex.exec(text);
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), bold: false });
  }

  return segments.length > 0 ? segments : [{ text, bold: false }];
}
