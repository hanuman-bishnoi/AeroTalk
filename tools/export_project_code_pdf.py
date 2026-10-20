from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Preformatted, PageBreak
from reportlab.lib import colors

ROOT = Path(__file__).resolve().parents[1]
OUT_FILE = ROOT / "Aerotalk_Project_Code.pdf"

# Include typical source/config text files only (skip binaries/huge deps).
INCLUDE_EXT = {
    ".py", ".js", ".jsx", ".ts", ".tsx", ".json", ".md", ".txt", ".yml", ".yaml",
    ".toml", ".ini", ".cfg", ".env", ".sql", ".css", ".scss", ".html", ".sh", ".ps1"
}
INCLUDE_FILENAMES = {
    "Dockerfile", "Makefile", "requirements.txt", "package.json", "package-lock.json",
    "tsconfig.json", "app.json", "eslint.config.js"
}
EXCLUDE_DIRS = {
    ".git", ".vscode", "node_modules", "__pycache__", ".expo", ".next", "dist", "build",
    ".venv", "venv", "data", "models"
}
MAX_FILE_BYTES = 1_500_000


def should_include(path: Path) -> bool:
    if any(part in EXCLUDE_DIRS for part in path.parts):
        return False
    if path.name in INCLUDE_FILENAMES:
        return True
    return path.suffix.lower() in INCLUDE_EXT


def all_files(root: Path):
    files = []
    for p in root.rglob("*"):
        if p.is_file() and should_include(p):
            try:
                if p.stat().st_size <= MAX_FILE_BYTES:
                    files.append(p)
            except OSError:
                continue
    return sorted(files)


def read_text_safe(path: Path) -> str:
    for enc in ("utf-8", "utf-8-sig", "latin-1"):
        try:
            return path.read_text(encoding=enc)
        except Exception:
            continue
    return "[Unreadable file due to encoding or permissions]"


def main() -> None:
    files = all_files(ROOT)

    doc = SimpleDocTemplate(str(OUT_FILE), pagesize=A4, leftMargin=24, rightMargin=24, topMargin=24, bottomMargin=24)
    styles = getSampleStyleSheet()

    title_style = styles["Title"]
    meta_style = styles["Normal"]
    file_style = ParagraphStyle(
        "FileHeader",
        parent=styles["Heading3"],
        textColor=colors.darkblue,
        spaceBefore=8,
        spaceAfter=4,
    )
    code_style = ParagraphStyle(
        "Code",
        fontName="Courier",
        fontSize=7.5,
        leading=9,
    )

    story = []
    story.append(Paragraph("AeroTalk Project Source Export", title_style))
    story.append(Spacer(1, 8))
    story.append(Paragraph(f"Root: {ROOT}", meta_style))
    story.append(Paragraph(f"Files included: {len(files)}", meta_style))
    story.append(PageBreak())

    for idx, path in enumerate(files, 1):
        rel = path.relative_to(ROOT).as_posix()
        story.append(Paragraph(f"{idx}. {rel}", file_style))
        content = read_text_safe(path)
        if not content.endswith("\n"):
            content += "\n"
        story.append(Preformatted(content, code_style))
        story.append(PageBreak())

    doc.build(story)
    print(f"Generated PDF: {OUT_FILE}")


if __name__ == "__main__":
    main()
