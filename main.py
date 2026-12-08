import hashlib
import json
import logging
import re
import time
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock
from uuid import uuid4

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from document_processing.process_document import process_document
from retrieval import refresh_retriever, retrieve, warmup_retriever

logger = logging.getLogger("uvicorn.error")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Warm up the SentenceTransformer model and FAISS index once at startup."""
    start = time.perf_counter()
    try:
        chunks_count = await run_in_threadpool(warmup_retriever)
        elapsed_ms = (time.perf_counter() - start) * 1000
        logger.info(
            "Startup warmup complete: %d chunks indexed in %.1f ms",
            chunks_count,
            elapsed_ms,
        )
    except FileNotFoundError:
        logger.info("Startup warmup skipped: no processed chunks found yet.")
    except RuntimeError as exc:
        logger.warning("Startup ML warmup deferred/unavailable: %s", exc)
    yield


app = FastAPI(
    title="Academic Information Assistant",
    description="Backend API for the CSA7200 RAG-based academic assistant.",
    version="0.1.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://academic-rag-assistant-five.vercel.app",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Project paths and upload limits
BASE_DIR = Path(__file__).resolve().parent
RAW_DATA_DIR = BASE_DIR / "data" / "raw"
PROCESSED_DATA_DIR = BASE_DIR / "data" / "processed"
REGISTRY_PATH = BASE_DIR / "data" / "documents_registry.json"
MAX_FILE_SIZE = 10 * 1024 * 1024  # 10 MB
_UUID_HEX_RE = re.compile(r"^[0-9a-f]{32}$", re.IGNORECASE)

documents_lock = Lock()


def _is_valid_pdf_file(pdf_path: Path) -> bool:
    """Return True if path is a non-empty file starting with the %PDF- header."""
    try:
        if not pdf_path.is_file() or pdf_path.stat().st_size == 0:
            return False
        with pdf_path.open("rb") as handle:
            return handle.read(5) == b"%PDF-"
    except OSError:
        return False


def _sha256_file(file_path: Path) -> str:
    """Compute a streaming SHA-256 digest for matching duplicate PDFs."""
    digest = hashlib.sha256()
    with file_path.open("rb") as handle:
        while chunk := handle.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def _looks_like_uuid_stem(name_or_stem: str) -> bool:
    stem = Path(name_or_stem).stem
    return bool(_UUID_HEX_RE.match(stem))


def _inspect_processed_chunks(stem: str) -> tuple[int, str | None]:
    """Read existing *_chunks.json metadata without reprocessing the PDF."""
    chunks_path = PROCESSED_DATA_DIR / f"{stem}_chunks.json"
    if not chunks_path.is_file():
        return 0, None
    try:
        payload = json.loads(chunks_path.read_text(encoding="utf-8-sig"))
    except (json.JSONDecodeError, UnicodeDecodeError, OSError):
        return 0, None
    if not isinstance(payload, list):
        return 0, None

    doc_name: str | None = None
    for item in payload:
        if isinstance(item, dict):
            meta = item.get("metadata")
            if isinstance(meta, dict) and isinstance(meta.get("document"), str):
                candidate = meta["document"].strip()
                if candidate and candidate != stem and not _looks_like_uuid_stem(candidate):
                    doc_name = candidate
                    break
    return len(payload), doc_name


def _load_registry() -> dict[str, dict]:
    """Load persisted document metadata from disk if present."""
    if not REGISTRY_PATH.is_file():
        return {}
    try:
        payload = json.loads(REGISTRY_PATH.read_text(encoding="utf-8"))
        if isinstance(payload, dict):
            return payload
    except (json.JSONDecodeError, OSError):
        pass
    return {}


def _save_registry(registry: dict[str, dict]) -> None:
    """Persist document metadata atomically without risking partial writes."""
    REGISTRY_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp_path = REGISTRY_PATH.with_suffix(".tmp")
    try:
        temp_path.write_text(
            json.dumps(registry, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        temp_path.replace(REGISTRY_PATH)
    finally:
        if temp_path.exists():
            temp_path.unlink()


def _sync_existing_documents(registry: dict[str, dict]) -> dict[str, dict]:
    """Register valid PDFs already on disk in data/raw without reprocessing."""
    if not RAW_DATA_DIR.is_dir():
        return registry

    pdf_files = sorted(
        (p for p in RAW_DATA_DIR.glob("*.pdf") if _is_valid_pdf_file(p)),
        key=lambda p: (p.stat().st_mtime, p.name),
    )
    if not pdf_files:
        return registry

    hash_to_name: dict[str, str] = {}
    for saved_as, record in registry.items():
        existing_pdf = RAW_DATA_DIR / saved_as
        filename = record.get("filename")
        if (
            isinstance(filename, str)
            and filename
            and not _looks_like_uuid_stem(filename)
            and existing_pdf.is_file()
        ):
            hash_to_name.setdefault(_sha256_file(existing_pdf), filename)

    for pdf_path in pdf_files:
        if not _looks_like_uuid_stem(pdf_path.stem):
            hash_to_name.setdefault(_sha256_file(pdf_path), pdf_path.name)

    changed = False
    for pdf_path in pdf_files:
        if pdf_path.name in registry:
            continue

        chunk_count, meta_doc_name = _inspect_processed_chunks(pdf_path.stem)
        if not _looks_like_uuid_stem(pdf_path.stem):
            resolved_name = pdf_path.name
        elif meta_doc_name:
            resolved_name = (
                meta_doc_name
                if meta_doc_name.lower().endswith(".pdf")
                else f"{meta_doc_name}.pdf"
            )
        else:
            resolved_name = hash_to_name.get(_sha256_file(pdf_path), pdf_path.name)

        stat = pdf_path.stat()
        registry[pdf_path.name] = {
            "filename": resolved_name,
            "saved_as": pdf_path.name,
            "size_bytes": stat.st_size,
            "uploaded_at": datetime.fromtimestamp(
                stat.st_mtime, tz=timezone.utc
            ).isoformat(),
            "status": "processed" if chunk_count > 0 else "uploaded_not_processed",
            "chunks_created": chunk_count,
        }
        changed = True

    if changed or not REGISTRY_PATH.is_file():
        _save_registry(registry)

    return registry


def _serialize_document(record: dict) -> dict:
    """Format an internal document record for the frontend."""
    raw_status = str(record.get("status", "")).lower()
    if raw_status == "processed":
        display_status = "Processed"
    elif raw_status == "uploaded_not_processed":
        display_status = "Pending"
    else:
        display_status = "Failed"
    return {
        "_id": record["saved_as"],
        "originalName": record["filename"],
        "fileType": "PDF",
        "size": record["size_bytes"],
        "createdAt": record["uploaded_at"],
        "status": display_status,
        "chunkCount": record.get("chunks_created", 0),
    }


def _resolve_source_name(raw_source: str, source_map: dict[str, str]) -> str:
    """Map stored UUID or chunk filenames back to readable document names."""
    resolved = source_map.get(raw_source) or source_map.get(f"{raw_source}.pdf")
    if resolved:
        return resolved
    if raw_source.endswith("_chunks.json"):
        stem = raw_source.removesuffix("_chunks.json")
        return source_map.get(f"{stem}.pdf", stem)
    return raw_source


def _build_source_map(registry: dict[str, dict]) -> dict[str, str]:
    """Build a fast stem/filename lookup table for chat source resolution."""
    mapping: dict[str, str] = {}
    for saved_as, record in registry.items():
        filename = record.get("filename")
        if filename:
            mapping[saved_as] = filename
            mapping[Path(saved_as).stem] = filename
    return mapping


def _format_page_range(start_page: int | None, end_page: int | None) -> str:
    """Format a single page or inclusive page range for display."""
    if start_page is None:
        return ""
    if end_page is None or end_page == start_page:
        return f"Page {start_page}"
    return f"Pages {start_page}-{end_page}"


documents = _sync_existing_documents(_load_registry())
source_name_map = _build_source_map(documents)


class ChatRequest(BaseModel):
    question: str
    top_k: int = 3


@app.get("/")
def home():
    return {
        "message": "Academic Information Assistant API is running",
        "status": "ok",
    }


@app.get("/health")
def health_check():
    with documents_lock:
        doc_count = len(documents)
    return {
        "status": "healthy",
        "documents_count": doc_count,
    }


@app.post("/chat")
async def chat(request: ChatRequest):
    chat_start = time.perf_counter()
    question = request.question.strip()
    if not question:
        raise HTTPException(
            status_code=400,
            detail="Question cannot be empty.",
        )

    top_k = max(1, min(request.top_k, 10))

    try:
        retrieval_start = time.perf_counter()
        results = await run_in_threadpool(retrieve, question, top_k)
        retrieval_ms = round((time.perf_counter() - retrieval_start) * 1000, 2)
    except FileNotFoundError:
        return {
            "question": question,
            "answer": (
                "No indexed academic documents were found. "
                "Please upload a PDF document first."
            ),
            "status": "no_documents",
            "mode": "retrieval_only",
            "retrieval_ms": 0.0,
            "sources": [],
        }
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Document retrieval failed: {exc}",
        ) from exc

    if not results:
        return {
            "question": question,
            "answer": "No matching passages were found in the indexed academic documents.",
            "status": "no_results",
            "mode": "retrieval_only",
            "retrieval_ms": retrieval_ms,
            "sources": [],
        }

    with documents_lock:
        lookup = source_name_map

    sources = []
    for rank, item in enumerate(results, start=1):
        metadata = item.get("metadata") if isinstance(item.get("metadata"), dict) else {}
        raw_source = str(
            item.get("source")
            or metadata.get("document")
            or "Unknown document"
        )
        doc_name = _resolve_source_name(raw_source, lookup)
        start_page = (
            metadata.get("start_page")
            if metadata.get("start_page") is not None
            else item.get("page")
        )
        end_page = (
            metadata.get("end_page")
            if metadata.get("end_page") is not None
            else start_page
        )
        chunk_index = (
            item.get("chunk")
            if item.get("chunk") is not None
            else metadata.get("chunk_index")
        )
        sources.append(
            {
                "rank": rank,
                "document": doc_name,
                "start_page": start_page,
                "end_page": end_page,
                "chunk_index": chunk_index,
                "score": round(float(item.get("score", 0.0)), 4),
                "text": item.get("text", ""),
            }
        )

    top_source = sources[0]
    page_label = _format_page_range(
        top_source["start_page"],
        top_source["end_page"],
    )
    page_suffix = f" ({page_label})" if page_label else ""
    answer = (
        f"Retrieved {len(sources)} relevant passage"
        f"{'s' if len(sources) != 1 else ''} "
        f"(retrieval-only mode — top match: {top_source['document']}{page_suffix})."
    )
    total_ms = round((time.perf_counter() - chat_start) * 1000, 2)
    logger.info(
        "POST /chat completed in %.2f ms (retrieval=%.2f ms, sources=%d)",
        total_ms,
        retrieval_ms,
        len(sources),
    )

    return {
        "question": question,
        "answer": answer,
        "status": "ok",
        "mode": "retrieval_only",
        "retrieval_ms": retrieval_ms,
        "sources": sources,
    }


@app.post("/upload")
@app.post("/documents")
async def upload_document(file: UploadFile = File(...)):
    if not file.filename or Path(file.filename).suffix.lower() != ".pdf":
        raise HTTPException(
            status_code=400,
            detail="Only PDF files are accepted.",
        )

    RAW_DATA_DIR.mkdir(parents=True, exist_ok=True)
    saved_path = RAW_DATA_DIR / f"{uuid4().hex}.pdf"
    size = 0

    try:
        with saved_path.open("wb") as destination:
            while True:
                chunk = await file.read(1024 * 1024)

                if not chunk:
                    break

                size += len(chunk)

                if size > MAX_FILE_SIZE:
                    raise HTTPException(
                        status_code=413,
                        detail="PDF exceeds the 10 MB upload limit.",
                    )

                destination.write(chunk)

        if size == 0:
            raise HTTPException(
                status_code=400,
                detail="The uploaded file is empty.",
            )

        with saved_path.open("rb") as uploaded:
            if uploaded.read(5) != b"%PDF-":
                raise HTTPException(
                    status_code=400,
                    detail="The uploaded file does not appear to be a valid PDF.",
                )

        # Automatically extract, clean, and chunk this uploaded PDF.
        result = await run_in_threadpool(
            process_document,
            saved_path,
            file.filename,
        )
        indexed_chunks = await run_in_threadpool(refresh_retriever)
        result["indexed_chunks"] = indexed_chunks

        record = {
            "filename": file.filename,
            "saved_as": saved_path.name,
            "size_bytes": size,
            "uploaded_at": datetime.now(timezone.utc).isoformat(),
            "status": result["status"],
            "pages_with_text": result["pages_with_text"],
            "chunks_created": result["chunks_created"],
            "indexed_chunks": result["indexed_chunks"],
        }

        with documents_lock:
            documents[saved_path.name] = record
            source_name_map[saved_path.name] = record["filename"]
            source_name_map[saved_path.stem] = record["filename"]
            _save_registry(documents)

        return {
            "message": "PDF uploaded and processed successfully.",
            "document": _serialize_document(record),
        }

    except HTTPException:
        if saved_path.exists():
            saved_path.unlink()
        raise

    except Exception as exc:
        if saved_path.exists():
            saved_path.unlink()

        raise HTTPException(
            status_code=422,
            detail=f"PDF processing failed: {exc}",
        ) from exc

    finally:
        await file.close()


@app.get("/documents")
def list_documents():
    with documents_lock:
        sorted_records = sorted(
            documents.values(),
            key=lambda record: record.get("uploaded_at", ""),
            reverse=True,
        )
        document_list = [_serialize_document(record) for record in sorted_records]

    return {
        "documents": document_list,
        "count": len(document_list),
    }