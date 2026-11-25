import axios from "axios";

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000";

export const MAX_PDF_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const DOC_COLORS = ["purple", "blue", "green", "orange"];

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 120000,
});

function pickDocColor(seed = "") {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return DOC_COLORS[hash % DOC_COLORS.length];
}

export function formatBytes(bytes) {
  if (typeof bytes !== "number" || Number.isNaN(bytes) || bytes <= 0) {
    return "0 KB";
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatDateLabel(isoString) {
  if (!isoString) return "Recently";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return "Recently";
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function normalizeDocument(doc, index = 0) {
  const name = doc?.originalName || doc?.filename || "Untitled.pdf";
  return {
    id: doc?._id || doc?.saved_as || `${name}-${index}`,
    name,
    type: doc?.fileType || "PDF",
    sizeBytes: doc?.size ?? 0,
    size: formatBytes(doc?.size ?? 0),
    date: formatDateLabel(doc?.createdAt),
    createdAt: doc?.createdAt || null,
    status: doc?.status || "Processed",
    chunkCount: doc?.chunkCount ?? 0,
    color: pickDocColor(name),
  };
}

export function extractErrorMessage(
  error,
  fallback = "Unable to reach the Academic Assistant backend."
) {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) {
    return detail;
  }
  if (error?.code === "ECONNABORTED") {
    return "The request timed out while waiting for the backend.";
  }
  if (!error?.response) {
    return `Cannot connect to backend at ${API_BASE_URL}. Make sure FastAPI is running.`;
  }
  return error?.message || fallback;
}

export async function checkHealth() {
  const { data } = await apiClient.get("/health");
  return {
    healthy: data?.status === "healthy",
    documentsCount: data?.documents_count ?? 0,
  };
}

export async function fetchDocuments() {
  const { data } = await apiClient.get("/documents");
  const list = Array.isArray(data?.documents) ? data.documents : [];
  return {
    documents: list.map(normalizeDocument),
    count: typeof data?.count === "number" ? data.count : list.length,
  };
}

export async function uploadDocument(file) {
  const formData = new FormData();
  formData.append("file", file);

  const { data } = await apiClient.post("/upload", formData);
  return {
    message: data?.message || "PDF uploaded and processed successfully.",
    document: normalizeDocument(data?.document),
  };
}

export async function askQuestion(question, topK = 3) {
  const { data } = await apiClient.post("/chat", {
    question,
    top_k: topK,
  });

  return {
    question: data?.question || question,
    answer: data?.answer || "",
    status: data?.status || "ok",
    mode: data?.mode || "retrieval_only",
    retrievalMs: typeof data?.retrieval_ms === "number" ? data.retrieval_ms : null,
    sources: Array.isArray(data?.sources) ? data.sources : [],
  };
}
