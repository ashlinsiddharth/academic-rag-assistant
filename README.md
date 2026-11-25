# Academic RAG Assistant

**RAG-Based Intelligent Academic Information Assistant for University Students**

An end-to-end Retrieval-Augmented Generation (RAG) web application that enables university students to upload academic PDFs, extract and chunk text, generate semantic embeddings with Sentence Transformers, index and search passages with FAISS, and review concise study-note key points with genuine document/page citations.

---

## Architecture

```text
academic-rag-assistant/
├── main.py                      # FastAPI entry point, startup FAISS warmup, /health, /upload, /documents, /chat
├── retrieval.py                 # Cached SentenceTransformer (all-MiniLM-L6-v2) + FAISS IndexFlatIP retriever
├── retrieval_demo.py            # CLI smoke test for FAISS retrieval
├── document_processing/
│   ├── process_document.py      # PyMuPDF text extraction, cleaning, and page-preserving 500-word chunking
│   ├── extract_text.py          # Legacy batch extraction script
│   ├── clean_text.py            # Legacy batch cleaning script
│   └── chunk_text.py            # Legacy batch chunking script
├── data/
│   ├── raw/                     # Sample academic PDFs + runtime uploads
│   └── processed/               # Cleaned text and chunk JSON outputs
├── frontend/                    # React + Vite + Bootstrap UI
│   ├── src/
│   │   ├── App.jsx              # Dashboard, Ask AI (Study Notes), Upload PDFs, My Documents, Settings
│   │   ├── App.css              # Custom workspace theme & responsive styles
│   │   ├── services/api.js      # Centralized Axios client for FastAPI endpoints
│   │   └── utils/studyNotes.js  # Concise key-point extractor & keyword/number highlighter
│   └── package.json
└── requirements.txt
```

---

## Features

- **PDF Ingestion Pipeline:** Validates `.pdf` uploads (`<= 10 MB`), extracts readable text per page with PyMuPDF (`pymupdf`), cleans whitespace, and creates overlapping 500-word chunks (`overlap=50`) preserving `start_page` and `end_page` metadata.
- **Fast Semantic Retrieval:** Uses `SentenceTransformer("all-MiniLM-L6-v2")` with normalized embeddings and `faiss.IndexFlatIP` cosine similarity search.
- **Startup Warmup & Model Caching:** Loads the embedding model once and builds the FAISS index at FastAPI startup (`lifespan`) with lazy-load fallback so non-ML routes (`/health`, `/documents`) remain resilient.
- **Persistent Document Registry:** Automatically registers existing PDFs in `data/raw/` and persists uploaded document metadata in `data/documents_registry.json` across restarts.
- **Study-Notes Chat UI:** Presents concise, bold-highlighted key points extracted strictly from retrieved passages (retrieval-only mode when no LLM is configured) alongside expandable top-3 source cards showing document name, page range, and cosine similarity score.

---

## Installation & Running Locally

### 1. Backend Setup (WSL2 Ubuntu Recommended on Windows)

> **Windows Note:** On Windows systems with Smart App Control enabled, `torch_python.dll` may be blocked (`WinError 4551`). Running the backend inside **WSL2 Ubuntu** runs the full PyTorch + Sentence Transformers + FAISS stack cleanly while remaining directly accessible from the Windows frontend at `http://localhost:8000`.

Inside **WSL2 Ubuntu** (with Python 3.12 recommended):

```bash
cd ~/academic-rag-assistant
python3.12 -m venv .venv
source .venv/bin/activate
pip install --index-url https://download.pytorch.org/whl/cpu torch
pip install -r requirements.txt
```

Start the FastAPI backend on `0.0.0.0:8000`:

```powershell
wsl -d Ubuntu -- bash -lc "cd ~/academic-rag-assistant && .venv/bin/python -m uvicorn main:app --host 0.0.0.0 --port 8000"
```

*(On Linux/macOS or Windows without Smart App Control blocks, run `uvicorn main:app --host 0.0.0.0 --port 8000` directly from the project root.)*

### 2. Frontend Setup (React + Vite)

```powershell
cd frontend
npm install
npm.cmd run dev
```

Open **`http://localhost:5173`** in your browser.

---

## API Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/` | API status banner |
| `GET` | `/health` | Health check and registered document count |
| `GET` | `/documents` | List registered academic PDFs with chunk counts and status |
| `POST` | `/upload` | Upload and process a PDF (`<= 10 MB`), updating the FAISS index |
| `POST` | `/chat` | Retrieve top-k matching passages with source document, pages, and similarity scores |
