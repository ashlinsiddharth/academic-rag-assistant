
import json
import re
from pathlib import Path

import pymupdf


# Project folders
PROJECT_DIR = Path(__file__).resolve().parent.parent
RAW_DIR = PROJECT_DIR / "data" / "raw"
PROCESSED_DIR = PROJECT_DIR / "data" / "processed"

# Chunking settings
CHUNK_SIZE = 500
CHUNK_OVERLAP = 50


def extract_pages(pdf_path: Path) -> list[dict]:
    """Extract readable text from each page of a PDF."""
    pages = []

    with pymupdf.open(pdf_path) as pdf:
        if pdf.is_encrypted:
            raise ValueError("Encrypted PDFs are not supported.")

        for page_number, page in enumerate(pdf, start=1):
            text = page.get_text("text")
            text = text.strip()

            if text:
                pages.append({
                    "page": page_number,
                    "text": text,
                })

    if not pages:
        raise ValueError(
            "No readable text was found. "
            "This PDF may be scanned and require OCR."
        )

    return pages


def clean_text(text: str) -> str:
    """Normalize whitespace without removing meaningful content."""
    text = text.replace("\x00", "")
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n[ \t]*\n+", "\n\n", text)
    return text.strip()


def chunk_pages(pages: list[dict]) -> list[dict]:
    """Create overlapping word chunks while preserving page numbers."""
    chunks = []
    words_with_pages = []

    for page in pages:
        for word in page["text"].split():
            words_with_pages.append((word, page["page"]))

    start = 0

    while start < len(words_with_pages):
        end = min(start + CHUNK_SIZE, len(words_with_pages))
        selected = words_with_pages[start:end]

        chunks.append({
            "text": " ".join(word for word, _ in selected),
            "metadata": {
                "document": "",
                "start_page": selected[0][1],
                "end_page": selected[-1][1],
                "chunk_index": len(chunks),
            },
        })

        if end == len(words_with_pages):
            break

        start = end - CHUNK_OVERLAP

    return chunks


def process_document(
    pdf_path: str | Path,
    document_name: str | None = None,
) -> dict:
    """
    Process one PDF:
    extract text, clean it, create chunks, and save JSON output.
    """
    pdf_path = Path(pdf_path).resolve()

    if not pdf_path.is_file():
        raise FileNotFoundError(f"PDF not found: {pdf_path}")

    if pdf_path.suffix.lower() != ".pdf":
        raise ValueError("Only PDF files can be processed.")

    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)

    pages = extract_pages(pdf_path)
    cleaned_pages = [
        {
            "page": page["page"],
            "text": clean_text(page["text"]),
        }
        for page in pages
    ]

    cleaned_pages = [
        page for page in cleaned_pages if page["text"]
    ]

    chunks = chunk_pages(cleaned_pages)

    storage_stem = pdf_path.stem
    source_name = document_name or storage_stem
    for chunk in chunks:
        chunk["metadata"]["document"] = source_name

    cleaned_path = PROCESSED_DIR / f"{storage_stem}_cleaned.txt"
    chunks_path = PROCESSED_DIR / f"{storage_stem}_chunks.json"

    cleaned_content = "\n\n".join(
        f"--- Page {page['page']} ---\n{page['text']}"
        for page in cleaned_pages
    )

    # Write temporary files first so partial output is less likely.
    cleaned_temp = cleaned_path.with_suffix(".tmp")
    chunks_temp = chunks_path.with_suffix(".tmp")

    try:
        cleaned_temp.write_text(cleaned_content, encoding="utf-8")
        chunks_temp.write_text(
            json.dumps(chunks, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        cleaned_temp.replace(cleaned_path)
        chunks_temp.replace(chunks_path)

    finally:
        if cleaned_temp.exists():
            cleaned_temp.unlink()
        if chunks_temp.exists():
            chunks_temp.unlink()

    return {
        "document": pdf_path.name,
        "pages_with_text": len(cleaned_pages),
        "chunks_created": len(chunks),
        "cleaned_text_file": str(cleaned_path),
        "chunks_file": str(chunks_path),
        "status": "processed",
    }


if __name__ == "__main__":
    print("Dynamic academic PDF processor")
    print(f"Input folder: {RAW_DIR}")
    print("Enter the path of one PDF to process.")
    print("Example: data/raw/student_20handbook.pdf")

    user_input = input("PDF path: ").strip().strip('"')
    pdf_file = Path(user_input)

    if not pdf_file.is_absolute():
        pdf_file = PROJECT_DIR / pdf_file

    try:
        result = process_document(pdf_file)
        print("\nProcessing successful!")
        print(json.dumps(result, indent=2))
    except Exception as exc:
        print(f"\nProcessing failed: {exc}")
