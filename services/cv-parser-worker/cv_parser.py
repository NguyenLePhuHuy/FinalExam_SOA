"""
Bóc tách CV PDF thật bằng PyMuPDF + Regex (chạy offline, không cần API key).
Đầu ra JSON chuẩn: full_name, email, phone, skills[], experience_years, education[], links[]
"""
import re
import time
import unicodedata
from datetime import date

import fitz  # PyMuPDF

PARSER_VERSION = "pymupdf-regex-1.0"
MAX_PAGES = 10


class CorruptPdfError(Exception):
    """File hỏng / không phải PDF / không có lớp text -> không retry, đẩy cv.parse_failed."""


# canonical skill -> các cách viết thường gặp
SKILL_ALIASES = {
    "JavaScript": ["javascript", "js", "es6"], "TypeScript": ["typescript", "ts"],
    "Node.js": ["node.js", "nodejs", "node js"], "Express": ["express", "expressjs", "express.js"],
    "NestJS": ["nestjs", "nest.js"], "React": ["react", "reactjs", "react.js"], "Next.js": ["next.js", "nextjs"],
    "Vue.js": ["vue", "vuejs", "vue.js"], "Angular": ["angular", "angularjs"], "Redux": ["redux"],
    "HTML": ["html", "html5"], "CSS": ["css", "css3"], "SASS": ["sass", "scss"], "Tailwind CSS": ["tailwind", "tailwindcss"],
    "Bootstrap": ["bootstrap"], "jQuery": ["jquery"],
    "Python": ["python"], "Django": ["django"], "Flask": ["flask"], "FastAPI": ["fastapi"],
    "Pandas": ["pandas"], "NumPy": ["numpy"], "Scikit-learn": ["scikit-learn", "sklearn"],
    "TensorFlow": ["tensorflow"], "PyTorch": ["pytorch"], "Machine Learning": ["machine learning", "ml"],
    "Deep Learning": ["deep learning"], "NLP": ["nlp"], "Spark": ["spark", "pyspark", "apache spark"],
    "Airflow": ["airflow"], "Kafka": ["kafka"], "Hadoop": ["hadoop"],
    "Java": ["java"], "Spring Boot": ["spring boot", "springboot"], "Spring": ["spring", "spring framework"],
    "Hibernate": ["hibernate"], "Kotlin": ["kotlin"], "Scala": ["scala"],
    "C": ["c language"], "C++": ["c++", "cpp"], "C#": ["c#", "csharp"], ".NET": [".net", "dotnet", "asp.net", ".net core"],
    "Go": ["golang", "go lang"], "Rust": ["rust"], "PHP": ["php"], "Laravel": ["laravel"], "Ruby": ["ruby"],
    "Ruby on Rails": ["rails", "ruby on rails"], "Swift": ["swift"], "Flutter": ["flutter"], "Dart": ["dart"],
    "React Native": ["react native"], "Android": ["android"], "iOS": ["ios"],
    "SQL": ["sql"], "MySQL": ["mysql"], "PostgreSQL": ["postgresql", "postgres"], "MongoDB": ["mongodb", "mongo"],
    "Redis": ["redis"], "Oracle": ["oracle"], "SQL Server": ["sql server", "mssql"], "Elasticsearch": ["elasticsearch", "elastic search"],
    "Docker": ["docker"], "Kubernetes": ["kubernetes", "k8s"], "AWS": ["aws", "amazon web services"],
    "Azure": ["azure"], "GCP": ["gcp", "google cloud"], "Linux": ["linux", "ubuntu", "centos"],
    "CI/CD": ["ci/cd", "cicd", "ci cd"], "Jenkins": ["jenkins"], "GitHub Actions": ["github actions"], "GitLab CI": ["gitlab ci"],
    "Terraform": ["terraform"], "Ansible": ["ansible"], "Nginx": ["nginx"],
    "Git": ["git"], "RabbitMQ": ["rabbitmq"], "Microservices": ["microservices", "microservice", "micro-service"],
    "SOA": ["soa", "service oriented"], "REST API": ["rest", "restful", "rest api"], "GraphQL": ["graphql"], "gRPC": ["grpc"],
    "Agile": ["agile"], "Scrum": ["scrum"], "Jira": ["jira"], "Figma": ["figma"], "Photoshop": ["photoshop"],
    "Unit Testing": ["unit test", "unit testing", "jest", "junit", "pytest"], "Selenium": ["selenium"],
    "Excel": ["excel"], "Power BI": ["power bi", "powerbi"], "Tableau": ["tableau"], "English": ["english", "ielts", "toeic", "tiếng anh"],
}

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?:\+?84|0)(?:[\s.\-]?\d){8,10}")
URL_RE = re.compile(r"(?:https?://)?(?:www\.)?(?:linkedin\.com|github\.com|gitlab\.com)/[^\s,;)]+", re.I)
NAME_LABEL_RE = re.compile(r"^\s*(?:họ\s*(?:và)?\s*tên|full\s*name|name|tên)\s*[:\-]\s*(.+)$", re.I | re.M)
EXP_EXPLICIT_RES = [
    re.compile(r"(\d{1,2}(?:[.,]\d)?)\s*\+?\s*(?:năm|years?|yrs?)\s*(?:of\s+)?(?:kinh\s*nghiệm|experience|exp)", re.I),
    re.compile(r"(?:kinh\s*nghiệm|experience)\s*[:\-]?\s*(?:hơn|trên|over|more than)?\s*(\d{1,2}(?:[.,]\d)?)\s*\+?\s*(?:năm|years?)", re.I),
]
PRESENT = r"(?:nay|hiện\s*tại|hiện\s*nay|present|now|current|đến\s*nay)"
DATE_TOKEN = r"(?:(\d{1,2})\s*[/\-.]\s*)?((?:19|20)\d{2})"
RANGE_RE = re.compile(DATE_TOKEN + r"\s*(?:-|–|—|to|đến|~)\s*(?:" + DATE_TOKEN + "|(" + PRESENT + "))", re.I)
EDU_KEYWORDS = ["đại học", "university", "college", "cao đẳng", "học viện", "institute", "bachelor", "master",
                "cử nhân", "kỹ sư", "thạc sĩ", "tiến sĩ", "phd", "gpa"]
SECTION_EXP = re.compile(r"^\s*(kinh\s*nghiệm(\s*làm\s*việc)?|work\s*experience|experience|employment|professional\s*experience)\s*:?\s*$", re.I)
SECTION_OTHER = re.compile(r"^\s*(học\s*vấn|education|kỹ\s*năng|skills|dự\s*án|projects?|chứng\s*chỉ|certifications?|hoạt\s*động|activities|sở\s*thích|interests|giải\s*thưởng|awards|người\s*tham\s*chiếu|references|mục\s*tiêu|objective|summary|giới\s*thiệu)\s*:?\s*$", re.I)
NOT_NAME_WORDS = {"curriculum", "vitae", "resume", "cv", "hồ sơ", "profile", "contact", "liên hệ", "thông tin"}


def _norm(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def extract_text(pdf_bytes: bytes):
    try:
        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    except Exception as e:  # noqa: BLE001
        raise CorruptPdfError(f"Không mở được PDF: {e}") from e
    if doc.needs_pass:
        raise CorruptPdfError("PDF được đặt mật khẩu")
    pages = min(doc.page_count, MAX_PAGES)
    text = "\n".join(doc.load_page(i).get_text("text") for i in range(pages))
    doc.close()
    text = _norm(text)
    if len(text.strip()) < 30:
        raise CorruptPdfError("PDF không có lớp text (có thể là ảnh scan)")
    return text, pages


def _skill_pattern(alias: str):
    return re.compile(r"(?<![a-z0-9+#.])" + re.escape(alias) + r"(?![a-z0-9+#])", re.I)


def extract_skills(text: str, job_skills):
    low = text.lower()
    found = []
    catalog = dict(SKILL_ALIASES)
    for js in job_skills or []:  # đảm bảo kỹ năng yêu cầu của Job luôn được dò
        if js not in catalog:
            catalog[js] = [js.lower(), js.lower().replace(".", ""), js.lower().replace(" ", "")]
    for canonical, aliases in catalog.items():
        if any(_skill_pattern(a).search(low) for a in aliases):
            found.append(canonical)
    # map về đúng tên kỹ năng như Job dùng (để Candidate Service so khớp)
    key = lambda s: re.sub(r"[^a-z0-9+#]", "", s.lower())  # noqa: E731
    job_map = {key(s): s for s in (job_skills or [])}
    return sorted({job_map.get(key(s), s) for s in found})


def extract_name(lines, email):
    m = NAME_LABEL_RE.search("\n".join(lines[:40]))
    if m:
        return m.group(1).strip()[:120]
    for line in lines[:12]:
        s = line.strip()
        if not s or "@" in s or any(ch.isdigit() for ch in s) or len(s) > 50:
            continue
        if any(w in s.lower() for w in NOT_NAME_WORDS):
            continue
        words = s.split()
        if 2 <= len(words) <= 6 and all(w[0].isupper() for w in words if w[0].isalpha()) and all(re.match(r"^[^\W\d_]+$", w) for w in words):
            return s.title() if s.isupper() else s
    if email:
        return email.split("@")[0]
    return None


def _months(m, y):
    return int(y) * 12 + (int(m) - 1 if m else 0)


def extract_experience_years(text: str, lines):
    explicit = []
    for rex in EXP_EXPLICIT_RES:
        for m in rex.finditer(text):
            try:
                v = float(m.group(1).replace(",", "."))
                if 0 <= v <= 45:
                    explicit.append(v)
            except ValueError:
                pass
    if explicit:
        return round(max(explicit), 1)

    # Không ghi rõ -> tính tổng thời gian từ các mốc thời gian trong mục Kinh nghiệm
    section, in_exp, has_section = [], False, False
    for line in lines:
        if SECTION_EXP.match(line):
            in_exp, has_section = True, True
            continue
        if SECTION_OTHER.match(line):
            in_exp = False
        if in_exp:
            section.append(line)
    if has_section:
        source = section
    else:
        source = [ln for ln in lines if not any(k in ln.lower() for k in EDU_KEYWORDS)]
    today = date.today()
    intervals = []
    for m in RANGE_RE.finditer("\n".join(source)):
        m1, y1, m2, y2, present = m.groups()
        start = _months(m1, y1)
        end = (today.year * 12 + today.month - 1) if present else (_months(m2, y2) if y2 else None)
        if end is None or end < start or y1 is None:
            continue
        if int(y1) < 1980 or int(y1) > today.year:
            continue
        intervals.append((start, end))
    if not intervals:
        return 0
    intervals.sort()
    merged = [list(intervals[0])]
    for s, e in intervals[1:]:
        if s <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])
    total_months = sum(e - s + 1 for s, e in merged)
    return round(total_months / 12, 1)


def extract_education(lines):
    out = []
    for line in lines:
        s = line.strip()
        if s and any(k in s.lower() for k in EDU_KEYWORDS) and len(s) < 160 and s not in out:
            out.append(s)
        if len(out) >= 4:
            break
    return out


def parse_cv(pdf_bytes: bytes, job_skills=None):
    started = time.time()
    text, pages = extract_text(pdf_bytes)
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    emails = EMAIL_RE.findall(text)
    email = emails[0].lower() if emails else None
    phone = None
    pm = PHONE_RE.search(text)
    if pm:
        digits = re.sub(r"\D", "", pm.group(0))
        phone = "0" + digits[2:] if digits.startswith("84") else digits
    result = {
        "full_name": extract_name(lines, email),
        "email": email,
        "phone": phone,
        "skills": extract_skills(text, job_skills),
        "experience_years": extract_experience_years(text, lines),
        "education": extract_education(lines),
        "links": sorted(set(URL_RE.findall(text)))[:5],
    }
    meta = {
        "parser_version": PARSER_VERSION,
        "pages": pages,
        "text_length": len(text),
        "duration_ms": int((time.time() - started) * 1000),
        "text_preview": text[:600],
    }
    return result, meta
