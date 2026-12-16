/**
 * Service helper untuk layanan MOI Screening (FastAPI).
 *
 * Tugas:
 * - Memetakan judul/posisi lowongan -> kode resmi MOI (MOI-OPS-01, dst) HANYA bila
 *   judulnya benar-benar cocok. Judul non-F&B (mis. "Software Engineer") TIDAK
 *   dipetakan ke kode F&B, melainkan memakai slug dinamis dari `job.title`/`job.id`
 *   (`buildDynamicJobId`) agar layanan AI tidak memuat rubrik hardcoded F&B.
 * - Memanggil endpoint `POST ${SCREENING_BASE_URL}/screen` (atau `MOI_SCREENING_API_URL`)
 *   dengan header `X-API-Key`.
 * - Menormalkan response JSON agar mudah disimpan ke Prisma.
 * - Fallback evaluasi skill LOKAL (`evaluateRequiredSkillsLocally`) berbasis
 *   `required_skills` lowongan + isi CV ketika layanan AI gagal/template F&B.
 *
 * Catatan keamanan:
 * - `SCREENING_API_KEY` HANYA dikirim sebagai header `X-API-Key` dan tidak
 *   pernah ditulis ke log.
 * - Tidak ada PII mentah kandidat (nama, dsb.) yang dicatat ke log.
 */

import { db } from '../prisma/db';

export type MoiJobId =
    | 'MOI-OPS-01'
    | 'MOI-OPS-02'
    | 'MOI-QC-01'
    | 'MOI-SCM-01'
    | 'MOI-FIN-01'
    | 'MOI-HR-01'
    | 'MOI-MKT-01'
    | 'MOI-SOS-01'
    | 'MOI-GFX-01'
    | 'MOI-BD-01';

/** Daftar 10 kode resmi MOI beserta nama posisinya. */
export const MOI_JOB_CODES: Record<MoiJobId, string> = {
    'MOI-OPS-01': 'Operational Staff',
    'MOI-OPS-02': 'Store Supervisor',
    'MOI-QC-01': 'Quality Control Staff',
    'MOI-SCM-01': 'Supply Chain Staff',
    'MOI-FIN-01': 'Finance Staff',
    'MOI-HR-01': 'HR Staff',
    'MOI-MKT-01': 'Marketing Staff',
    'MOI-SOS-01': 'Social Media Specialist',
    'MOI-GFX-01': 'Graphic Designer',
    'MOI-BD-01': 'Business Development',
};

/**
 * Catatan: judul lowongan yang TIDAK cocok dengan salah satu posisi resmi MOI
 * TIDAK lagi dipetakan ke kode F&B apa pun (sebelumnya fallback ke
 * `MOI-OPS-01`/"Operational Staff"). Memetakan posisi non-F&B (mis. "Software
 * Engineer", "AI Engineer", "Developer") ke kode F&B membuat layanan AI
 * eksternal memuat rubrik hardcoded F&B ("Customer Service", "Food Handling",
 * "POS System", "Teamwork", "SMA/SMK") yang tidak relevan dengan lowongan.
 * Sebagai gantinya, `job_id` dibiarkan dinamis (lihat `buildDynamicJobId`).
 */

/**
 * Aturan pemetaan judul/posisi lowongan -> kode resmi MOI.
 * Urutan penting: pola yang lebih spesifik diperiksa lebih dahulu
 * (mis. "Social Media" sebelum "Marketing").
 */
const JOB_ID_RULES: ReadonlyArray<{ id: MoiJobId; patterns: RegExp[] }> = [
    {
        id: 'MOI-SOS-01',
        patterns: [
            /\bsocial media\b/i,
            /\bsosial media\b/i,
            /\bsosmed\b/i,
            /\bcontent (creator|specialist|writer)\b/i,
            /\bkonten\b/i,
        ],
    },
    {
        id: 'MOI-GFX-01',
        patterns: [
            /\bgraphic design/i,
            /\bdesain grafis\b/i,
            /\bgrafis\b/i,
            /\bdesigner\b/i,
            /\bdesainer\b/i,
            /\bvisual\b/i,
        ],
    },
    {
        id: 'MOI-QC-01',
        patterns: [
            /\bquality control\b/i,
            /\bquality assurance\b/i,
            /\bqc\b/i,
            /\bqa\b/i,
            /\bmutu\b/i,
        ],
    },
    {
        id: 'MOI-SCM-01',
        patterns: [
            /\bsupply chain\b/i,
            /\bscm\b/i,
            /\blogistik\b/i,
            /\blogistics\b/i,
            /\bprocurement\b/i,
            /\bpurchasing\b/i,
            /\bgudang\b/i,
            /\bwarehouse\b/i,
            /\binventory\b/i,
        ],
    },
    {
        id: 'MOI-FIN-01',
        patterns: [
            /\bfinance\b/i,
            /\bkeuangan\b/i,
            /\baccounting\b/i,
            /\bakuntansi\b/i,
            /\baccountant\b/i,
            /\bpajak\b/i,
            /\btax\b/i,
        ],
    },
    {
        id: 'MOI-HR-01',
        patterns: [
            /\bhuman resource/i,
            /\bhuman capital\b/i,
            /\bhrd?\b/i,
            /\brecruit/i,
            /\brekrut/i,
            /\bpersonalia\b/i,
            /\bpeople\b/i,
        ],
    },
    {
        id: 'MOI-BD-01',
        patterns: [
            /\bbusiness development\b/i,
            /\bbizdev\b/i,
            /\bbusiness dev\b/i,
            /\bpartnership\b/i,
            /\bkemitraan\b/i,
        ],
    },
    {
        id: 'MOI-OPS-02',
        patterns: [
            /\bsupervisor\b/i,
            /\bspv\b/i,
            /\bkepala toko\b/i,
            /\bteam leader\b/i,
            /\bleader\b/i,
        ],
    },
    {
        id: 'MOI-MKT-01',
        patterns: [
            /\bmarketing\b/i,
            /\bpemasaran\b/i,
            /\bpromotion\b/i,
            /\bpromosi\b/i,
            /\bbrand\b/i,
        ],
    },
];

/**
 * Memetakan judul/posisi lowongan dari database ke kode resmi MOI.
 *
 * Mengembalikan `null` bila judul TIDAK cocok dengan salah satu posisi resmi
 * MOI (mis. "Software Engineer", "AI Engineer", "Developer"). Sengaja TIDAK
 * fallback ke `MOI-OPS-01`/"Operational Staff" (atau kode F&B lain) agar layanan
 * AI eksternal tidak memuat rubrik hardcoded F&B untuk posisi non-F&B.
 */
export const mapJobTitleToMoiJobId = (jobTitle?: string | null): MoiJobId | null => {
    const title = String(jobTitle ?? '').trim();
    if (!title) return null;

    for (const rule of JOB_ID_RULES) {
        if (rule.patterns.some((pattern) => pattern.test(title))) return rule.id;
    }

    return null;
};

/** Membuat slug dinamis (huruf kecil, dipisah tanda hubung) dari judul posisi. */
const slugifyJobTitle = (value?: string | null): string =>
    String(value ?? '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);

/**
 * Menentukan nilai `job_id` yang dikirim ke layanan AI.
 *
 * - Bila judul lowongan cocok dengan posisi resmi MOI -> pakai kode resminya
 *   (mis. `MOI-MKT-01`) sehingga rubrik resmi posisi tersebut yang dipakai.
 * - Bila TIDAK cocok (posisi non-F&B seperti "Software Engineer"/"AI Engineer")
 *   -> JANGAN pakai kode F&B mana pun. Pakai slug dinamis dari `job.title`
 *   (fallback ke `job.id` bila judul kosong / tidak menghasilkan slug). Slug ini
 *   bukan kode MOI sehingga layanan AI tidak dapat memuat rubrik hardcoded F&B
 *   dan wajib memakai rubrik dinamis dari `job_description`/`requirements`/
 *   `required_skills`.
 * - Bila judul & `job.id` sama-sama kosong -> `undefined` (field `job_id`
 *   dihilangkan dari payload).
 */
export const buildDynamicJobId = (
    jobTitle?: string | null,
    jobId?: string | null
): string | undefined => {
    const matched = mapJobTitleToMoiJobId(jobTitle);
    if (matched) return matched;

    const slug = slugifyJobTitle(jobTitle);
    if (slug) return slug;

    const fallbackId = String(jobId ?? '').trim();
    return fallbackId ? fallbackId : undefined;
};

export interface ScreeningCandidateInput {
    candidateId?: string | null;
    fullName: string;
    email?: string | null;
    education?: string | null;
    desiredPosition?: string | null;
    /** Deskripsi pekerjaan lowongan (konteks penilaian). */
    jobDescription?: string | null;
    /** Kualifikasi/persyaratan lowongan (konteks penilaian). */
    jobRequirements?: string | null;
    /** Teks hasil ekstraksi CV PDF pelamar (konteks penilaian). */
    cvText?: string | null;
    /** Isi surat lamaran/cover letter pelamar (konteks penilaian). */
    coverLetter?: string | null;
    /** Daftar skill yang terdeteksi dari CV/form pelamaran. */
    skills?: string[];
    /** Daftar sertifikasi yang terdeteksi. */
    certifications?: string[];
    /** Perkiraan jumlah tahun pengalaman kerja. */
    experienceYears?: number | null;
    category?: string | null;
    previousIndustry?: string | null;
}

/** Bentuk response JSON dari FastAPI `/screen` (semua field opsional agar tahan variasi). */
export interface ScreeningApiResponse {
    candidate_id?: unknown;
    job_id?: unknown;
    job_position?: unknown;
    score?: unknown;
    decision?: unknown;
    decision_threshold?: unknown;
    decision_reasons?: unknown;
    summary?: unknown;
    highlights?: unknown;
    ringkasan_cv?: unknown;
    catatan_kecocokan?: unknown;
    sub_scores?: unknown;
    matched_skills?: unknown;
    missing_skills?: unknown;
    reasons?: unknown;
    model_version?: unknown;
    mode?: unknown;
}

export interface ScreeningOutcome {
    aiScore: number;
    aiInsight: string;
    /** Keputusan screening otomatis dari layanan AI (mis. DITERIMA/DITOLAK). */
    decision: string | null;
    /** Ambang batas skor untuk keputusan (0-100). */
    decisionThreshold: number | null;
    /** Alasan/justifikasi terarah di balik skor & keputusan. */
    scoreJustification: string;
    /** Ringkasan singkat untuk scan cepat HR. */
    summary: string;
    /** Kelebihan/poin kuat kandidat yang relevan dengan posisi. */
    strengths: string[];
    /** Kekurangan/catatan risiko (gap) dibanding kualifikasi lowongan. */
    gaps: string[];
    /** Rekomendasi keputusan untuk HRD. */
    recommendation: string;
    /** Pertanyaan wawancara yang disarankan untuk HRD. */
    interviewQuestions: string[];
    matchedSkills: string[];
    missingSkills: string[];
    subScores: Record<string, number>;
    jobPosition: string | null;
    modelVersion: string | null;
    mode: string | null;
    raw: ScreeningApiResponse;
}

/** Batas waktu pemanggilan layanan screening (30 detik). */
const SCREENING_TIMEOUT_MS = 30_000;

/**
 * Membersihkan base URL layanan screening: hapus trailing `/` dan `/docs`.
 * Dibuat toleran terhadap nilai yang disalin dari Swagger UI (mis. `.../docs`).
 */
const normalizeBaseUrl = (rawUrl: string): string =>
    rawUrl
        .trim()
        .replace(/\/+$/, '')
        .replace(/\/docs$/i, '')
        .replace(/\/+$/, '');

/**
 * Menentukan base URL layanan screening dari environment.
 * Beberapa nama variabel didukung agar kompatibel, dengan urutan prioritas:
 *   1. `MOI_SCREENING_API_URL`
 *   2. `SCREENING_BASE_URL`
 *   3. `AI_SERVICE_URL`
 */
const resolveScreeningBaseUrl = (): string =>
    normalizeBaseUrl(
        process.env['MOI_SCREENING_API_URL'] ??
            process.env['SCREENING_BASE_URL'] ??
            process.env['AI_SERVICE_URL'] ??
            ''
    );

const clampScore = (value: number): number => Math.min(100, Math.max(0, Math.round(value)));

const toNumber = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) ? value : null;

const toStringValue = (value: unknown): string =>
    typeof value === 'string' ? value.trim() : '';

const toStringArray = (value: unknown): string[] => {
    if (Array.isArray(value)) {
        return value
            .map((item) => {
                if (typeof item === 'string') return item.trim();
                if (item && typeof item === 'object') {
                    // Dukung objek `Highlight` FastAPI: { key, label, detail, evidence }.
                    const obj = item as Record<string, unknown>;
                    const label = toStringValue(obj['label']);
                    const detail = toStringValue(obj['detail']);
                    if (label && detail) return `${label}: ${detail}`;
                    return label || detail || toStringValue(obj['key']);
                }
                return '';
            })
            .filter((item) => item.length > 0);
    }
    const single = toStringValue(value);
    return single ? [single] : [];
};

const unique = (values: string[]): string[] => Array.from(new Set(values));

/** Mengubah objek nilai apa pun menjadi `Record<string, number>` (abaikan non-angka). */
const toNumberRecord = (value: unknown): Record<string, number> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const out: Record<string, number> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        const num = toNumber(raw);
        if (num !== null) out[key] = num;
    }
    return out;
};

/** Label ramah-baca untuk sub-skor dari layanan screening. */
const SUB_SCORE_LABELS: Record<string, string> = {
    skill_match: 'kecocokan skill',
    exp_score: 'pengalaman',
    edu_score: 'pendidikan',
    jd_similarity: 'kemiripan deskripsi pekerjaan',
    position_match: 'kesesuaian posisi',
    cert_bonus: 'sertifikasi',
    english_score: 'kemampuan bahasa Inggris',
    industry_match: 'kesesuaian industri',
};

const formatSubScores = (subScores: Record<string, number>): string => {
    const parts: string[] = [];
    for (const [key, value] of Object.entries(subScores)) {
        if (key === 'n_matched' || key === 'n_missing') continue;
        const label = SUB_SCORE_LABELS[key] ?? key;
        const shown = value >= 0 && value <= 1 ? `${Math.round(value * 100)}%` : String(value);
        parts.push(`${label} ${shown}`);
    }
    return parts.join(', ');
};

/**
 * Pola kalimat penilaian yang benar-benar menandakan kekurangan/gap.
 * Sengaja hanya memakai penanda kuat ("belum", "di bawah", "kurang", "rendah")
 * agar kalimat positif seperti "... memenuhi syarat minimum" atau
 * "posisi tanpa syarat minimum" tidak keliru masuk ke daftar gap.
 */
const NEGATIVE_REASON = /(belum|di bawah|kurang|rendah)/i;

const deriveStrengths = (highlights: string[], matchedSkills: string[]): string[] => {
    const items = [...highlights];
    for (const skill of matchedSkills) {
        items.push(`Menguasai skill inti posisi: ${skill}`);
    }
    return unique(items).slice(0, 10);
};

const deriveGaps = (missingSkills: string[], reasons: string[], decisionReasons: string[]): string[] => {
    const items: string[] = missingSkills.map((skill) => `Belum terlihat penguasaan skill wajib: ${skill}`);
    for (const reason of [...reasons, ...decisionReasons]) {
        if (NEGATIVE_REASON.test(reason)) items.push(reason);
    }
    return unique(items).slice(0, 10);
};

const deriveRecommendation = (
    decision: string,
    threshold: number | null,
    score: number,
    gaps: string[],
    strengths: string[]
): string => {
    const upper = decision.toUpperCase();
    const thresholdText = threshold !== null ? ` (ambang lolos ${threshold})` : '';
    const accepted = /TERIMA|LOLOS|ACCEPT|LANJUT|HIRE/.test(upper);
    const rejected = /TOLAK|REJECT|GAGAL/.test(upper);

    let base: string;
    if (accepted) {
        base = `DISARANKAN untuk dilanjutkan ke tahap berikutnya (wawancara). Skor ${score}/100 berada pada/atas ambang lolos${thresholdText}.`;
    } else if (rejected) {
        base = `DISARANKAN untuk tidak dilanjutkan ke tahap berikutnya. Skor ${score}/100 berada di bawah ambang lolos${thresholdText}.`;
    } else {
        base = `Perlu tinjauan HRD lebih lanjut. Skor ${score}/100${thresholdText}.`;
    }

    const notes: string[] = [];
    if (strengths.length > 0) notes.push(`Pertimbangkan poin kuat: ${strengths.slice(0, 3).join('; ')}.`);
    if (gaps.length > 0) notes.push(`Perhatikan gap: ${gaps.slice(0, 3).join('; ')}.`);
    return [base, ...notes].join(' ');
};

/** Memecah teks persyaratan lowongan menjadi butir-butir singkat. */
const splitRequirementItems = (requirements: string): string[] =>
    requirements
        .split(/[\n\r;•·]|(?:^|\s)[-*]\s+/g)
        .map((item) => item.replace(/\s+/g, ' ').trim())
        .filter((item) => item.length >= 8 && item.length <= 160)
        .slice(0, 3);

const deriveInterviewQuestions = (input: {
    jobTitle: string;
    missingSkills: string[];
    matchedSkills: string[];
    jobRequirements: string;
}): string[] => {
    const questions: string[] = [];
    const position = input.jobTitle.trim() || 'posisi ini';

    for (const skill of input.missingSkills.slice(0, 3)) {
        questions.push(
            `Anda belum menunjukkan penguasaan "${skill}". Bagaimana Anda memenuhi atau menutup gap ini? Berikan contoh nyata.`
        );
    }
    for (const skill of input.matchedSkills.slice(0, 2)) {
        questions.push(`Ceritakan contoh konkret saat Anda menggunakan "${skill}" dan hasil terukurnya.`);
    }
    for (const requirement of splitRequirementItems(input.jobRequirements)) {
        questions.push(`Terkait persyaratan lowongan "${requirement}", bagaimana Anda memenuhinya?`);
    }
    questions.push(`Apa motivasi utama Anda melamar posisi ${position}, dan mengapa Anda cocok untuk peran ini?`);
    questions.push('Bagaimana Anda memprioritaskan pekerjaan saat beberapa tenggat datang bersamaan?');

    return unique(questions).slice(0, 8);
};

export interface ScreeningNormalizeContext {
    /** Judul posisi (untuk menyusun pertanyaan wawancara yang spesifik). */
    jobTitle?: string | null;
    /** Persyaratan lowongan (untuk menyusun pertanyaan wawancara yang spesifik). */
    jobRequirements?: string | null;
}

/**
 * Menormalkan response FastAPI menjadi `ScreeningOutcome` yang lengkap & siap
 * disimpan ke `ScreeningResult`. Selain skor & narasi, fungsi ini menurunkan
 * field terstruktur: justifikasi skor, kelebihan, gap, rekomendasi keputusan,
 * dan pertanyaan wawancara yang disarankan untuk HRD.
 */
export const normalizeScreeningResponse = (
    data: ScreeningApiResponse,
    context: ScreeningNormalizeContext = {}
): ScreeningOutcome => {
    const rawScore = toNumber(data.score);
    let aiScore = 0;
    if (rawScore !== null) {
        // Sebagian service mengirim skor dalam rentang 0-1; normalisasi ke 0-100.
        const scaled = rawScore > 0 && rawScore < 1 ? rawScore * 100 : rawScore;
        aiScore = clampScore(scaled);
    }

    const summary = toStringValue(data.summary);
    const ringkasanCv = toStringValue(data.ringkasan_cv);
    const catatanKecocokan = toStringValue(data.catatan_kecocokan);
    const decision = toStringValue(data.decision);
    const thresholdRaw = toNumber(data.decision_threshold);
    const decisionThreshold = thresholdRaw !== null ? Math.round(thresholdRaw) : null;
    const decisionReasons = toStringArray(data.decision_reasons);
    const reasons = toStringArray(data.reasons);
    const highlights = toStringArray(data.highlights);
    const matchedSkills = toStringArray(data.matched_skills);
    const missingSkills = toStringArray(data.missing_skills);
    const subScores = toNumberRecord(data.sub_scores);
    const jobPosition = toStringValue(data.job_position) || context.jobTitle?.trim() || null;
    const modelVersion = toStringValue(data.model_version) || null;
    const mode = toStringValue(data.mode) || null;

    const strengths = deriveStrengths(highlights, matchedSkills);
    const gaps = deriveGaps(missingSkills, reasons, decisionReasons);
    const recommendation = deriveRecommendation(decision, decisionThreshold, aiScore, gaps, strengths);
    const interviewQuestions = deriveInterviewQuestions({
        jobTitle: jobPosition ?? '',
        missingSkills,
        matchedSkills,
        jobRequirements: context.jobRequirements ?? '',
    });

    const combinedReasons = unique([...decisionReasons, ...reasons]);

    // Justifikasi skor: keputusan + ambang + alasan + rincian sub-skor.
    const justificationParts: string[] = [];
    if (decision) {
        justificationParts.push(
            decisionThreshold !== null
                ? `Keputusan ${decision} dengan skor ${aiScore}/100 dibanding ambang lolos ${decisionThreshold}.`
                : `Keputusan ${decision} dengan skor ${aiScore}/100.`
        );
    } else {
        justificationParts.push(`Skor kecocokan ${aiScore}/100.`);
    }
    if (combinedReasons.length > 0) justificationParts.push(combinedReasons.join(' '));
    const subScoreText = formatSubScores(subScores);
    if (subScoreText) justificationParts.push(`Rincian sub-skor: ${subScoreText}.`);
    const scoreJustification = justificationParts.join(' ').trim();

    // Narasi lengkap multi-bagian untuk kolom aiInsight.
    const narrative: string[] = [];
    if (summary) narrative.push(`Ringkasan: ${summary}`);
    if (ringkasanCv && ringkasanCv !== summary) narrative.push(`Ringkasan CV: ${ringkasanCv}`);
    narrative.push(`Skor Kecocokan: ${aiScore}/100${decision ? ` (keputusan: ${decision})` : ''}`);
    if (scoreJustification) narrative.push(`Justifikasi Skor: ${scoreJustification}`);
    if (strengths.length > 0) narrative.push(`Kelebihan / Poin Kuat:\n- ${strengths.join('\n- ')}`);
    if (gaps.length > 0) narrative.push(`Kekurangan / Catatan Risiko (Gap):\n- ${gaps.join('\n- ')}`);
    if (recommendation) narrative.push(`Rekomendasi Keputusan: ${recommendation}`);
    if (interviewQuestions.length > 0) {
        narrative.push(`Pertanyaan Wawancara Disarankan:\n- ${interviewQuestions.join('\n- ')}`);
    }
    if (catatanKecocokan) narrative.push(`Catatan Kecocokan: ${catatanKecocokan}`);

    const aiInsight = narrative.join('\n\n').trim() || 'Hasil screening tidak menyertakan ringkasan naratif.';

    return {
        aiScore,
        aiInsight,
        decision: decision || null,
        decisionThreshold,
        scoreJustification,
        summary,
        strengths,
        gaps,
        recommendation,
        interviewQuestions,
        matchedSkills,
        missingSkills,
        subScores,
        jobPosition,
        modelVersion,
        mode,
        raw: data,
    };
};

/**
 * Mengambil data lowongan terbaru langsung dari database memakai `jobId` lamaran.
 * Best-effort: bila `jobId` kosong atau query gagal, dikembalikan `null` sehingga
 * pemanggil memakai konteks lowongan yang tersedia tanpa menggagalkan screening.
 */
const fetchFreshJob = async (jobId?: string | null) => {
    if (!jobId) return null;
    try {
        return await db.orm.public.Job.where({ id: String(jobId) }).first();
    } catch (error) {
        console.warn(
            `Screening: gagal mengambil data lowongan terbaru untuk jobId=${String(jobId)}; ` +
                'menggunakan konteks lowongan yang tersedia.',
            error instanceof Error ? error.message : error
        );
        return null;
    }
};

/**
 * Memecah teks lowongan menjadi butir-butir skill/kualifikasi.
 * Pemisah: baris baru (`\n`/`\r`), koma, titik koma, dan bullet (`•`/`·`).
 * Penanda daftar di awal butir (`-`, `*`, `1.`) dibuang.
 */
const splitSkillPoints = (text: string): string[] =>
    text
        .split(/[\n\r,;•·]+/)
        .map((item) => item.replace(/^\s*(?:[-*•·]|\d+[.)])\s*/, ''))
        .map((item) => item.replace(/\s+/g, ' ').trim())
        .filter((item) => item.length >= 2 && item.length <= 200);

/**
 * Menurunkan daftar `required_skills` DINAMIS dari persyaratan & deskripsi
 * lowongan di database (bukan template hardcoded seperti "Operational Staff" /
 * "Customer Service" / "Food Handling"). Butir dipecah berdasarkan baris baru
 * (`\n`) atau koma; bila teks tidak memuat pemisah, kalimat utuhnya dipakai
 * sebagai satu butir. Hasil di-dedupe (case-insensitive) & dibatasi jumlahnya
 * agar payload ke layanan AI tetap ringkas.
 */
export const extractRequiredSkills = (...texts: Array<string | null | undefined>): string[] => {
    const items: string[] = [];
    const seen = new Set<string>();

    for (const text of texts) {
        const raw = String(text ?? '').trim();
        if (!raw) continue;

        let points = splitSkillPoints(raw);
        // Bila tidak terpecah (tanpa pemisah baris/koma), pakai kalimat utuh.
        if (points.length === 0) {
            const single = raw.replace(/\s+/g, ' ').trim();
            if (single.length >= 2) points = [single.slice(0, 200)];
        }

        for (const point of points) {
            const key = point.toLowerCase();
            if (seen.has(key)) continue;
            seen.add(key);
            items.push(point);
        }
    }

    return items.slice(0, 30);
};

/**
 * Penanda skill/rubrik template hardcoded layanan AI untuk posisi F&B /
 * "Operational Staff". Dipakai untuk mendeteksi bila layanan AI mengembalikan
 * rubrik F&B generik padahal lowongan BUKAN posisi F&B. Seluruh nilai sudah
 * dinormalkan (huruf kecil, tanpa tanda baca).
 */
const FNB_RUBRIC_MARKERS: readonly string[] = [
    'customer service',
    'food handling',
    'food safety',
    'haccp',
    'pos system',
    'teamwork',
    'sma smk',
    'operational staff',
];

/**
 * Penanda yang SANGAT khas F&B (jarang relevan untuk posisi non-F&B). Dipakai
 * sebagai sinyal utama agar hasil posisi non-F&B yang kebetulan menyebut
 * "teamwork"/"customer service" tidak keliru dianggap template F&B.
 */
const FNB_STRONG_MARKERS: readonly string[] = [
    'food handling',
    'food safety',
    'haccp',
    'pos system',
    'sma smk',
];

/** Kata umum yang TIDAK dianggap sebagai kata kunci skill (agar pencocokan tajam). */
const SKILL_STOPWORDS: ReadonlySet<string> = new Set([
    'yang', 'dan', 'atau', 'untuk', 'dengan', 'pada', 'dari', 'ini', 'itu', 'serta',
    'agar', 'akan', 'dapat', 'mampu', 'memiliki', 'memahami', 'menguasai', 'mengerti',
    'memenuhi', 'minimal', 'maksimal', 'lebih', 'kurang', 'paling', 'sangat', 'baik',
    'wajib', 'harus', 'diutamakan', 'diperlukan', 'dibutuhkan', 'disyaratkan', 'plus',
    'pengalaman', 'experience', 'tahun', 'year', 'years', 'kerja', 'work', 'karyawan',
    'kandidat', 'the', 'and', 'or', 'for', 'with', 'from', 'that', 'this', 'have',
    'has', 'able', 'ability', 'good', 'knowledge', 'understanding', 'familiar',
    'preferred', 'required', 'skills', 'skill', 'candidate', 'posisi', 'position',
    'job', 'role', 'team',
]);

/** Menormalkan teks untuk pencocokan skill (huruf kecil, tanpa tanda baca). */
const normalizeForMatch = (value?: string | null): string =>
    String(value ?? '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9\s]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

/** Mengambil kata kunci bermakna (>=4 huruf, bukan stopword) dari sebuah teks. */
const significantTokens = (value: string): string[] =>
    normalizeForMatch(value)
        .split(' ')
        .filter((token) => token.length >= 4 && !SKILL_STOPWORDS.has(token));

export interface LocalSkillEvaluation {
    /** Butir `required_skills` yang terlihat dikuasai kandidat. */
    matched: string[];
    /** Butir `required_skills` yang belum terlihat pada CV/kandidat. */
    missing: string[];
    /** Rasio kecocokan (0-1). */
    ratio: number;
    /** Skor akhir 0-100 berbasis kecocokan skill. */
    score: number;
}

/**
 * Mengevaluasi kecocokan `requiredSkills` lowongan terhadap isi teks CV + data
 * kandidat secara LOKAL (tanpa layanan AI). Dipakai saat layanan AI tidak dapat
 * dihubungi atau mengembalikan rubrik template F&B yang tidak relevan, sehingga
 * gap & skor tetap mencerminkan kecocokan skill lowongan di database.
 *
 * Heuristik:
 * - Butir `required_skills` dianggap cocok bila frasa utuhnya muncul pada teks
 *   kandidat, atau sebagian besar kata kuncinya muncul pada teks kandidat.
 * - Butir tanpa kata kunci bermakna (mis. hanya "pengalaman minimal 2 tahun")
 *   dilewati agar tidak salah dihitung sebagai gap.
 */
export const evaluateRequiredSkillsLocally = (input: {
    requiredSkills: string[];
    candidateSkills?: string[];
    cvText?: string | null;
    coverLetter?: string | null;
}): LocalSkillEvaluation => {
    const candidateSkills = Array.isArray(input.candidateSkills)
        ? input.candidateSkills.map((s) => String(s)).filter((s) => s.trim().length > 0)
        : [];
    const haystack = normalizeForMatch(
        [input.cvText, input.coverLetter, candidateSkills.join(' ')].join(' \n ')
    );
    const normalizedCandidateSkills = candidateSkills
        .map((s) => normalizeForMatch(s))
        .filter((s) => s.length >= 4);

    const matched: string[] = [];
    const missing: string[] = [];

    for (const skill of input.requiredSkills) {
        const label = String(skill ?? '').trim();
        if (!label) continue;

        const normalizedSkill = normalizeForMatch(label);
        if (!normalizedSkill) continue;

        let isMatch = false;

        // 1) Frase utuh muncul pada teks kandidat (skill eksplisit).
        if (normalizedSkill.length <= 40 && haystack.includes(normalizedSkill)) {
            isMatch = true;
        }

        // 2) Tumpang-tindih dengan skill kandidat yang sudah terstruktur.
        if (!isMatch) {
            for (const candidateSkill of normalizedCandidateSkills) {
                if (candidateSkill === normalizedSkill) {
                    isMatch = true;
                    break;
                }
                if (
                    normalizedSkill.includes(candidateSkill) ||
                    candidateSkill.includes(normalizedSkill)
                ) {
                    isMatch = true;
                    break;
                }
            }
        }

        // 3) Tumpang-tindih kata kunci untuk butir berupa kalimat persyaratan.
        if (!isMatch) {
            const tokens = significantTokens(label);
            if (tokens.length === 0) {
                // Tidak ada kata kunci bermakna -> tidak dapat dinilai; lewati.
                continue;
            }
            const hits = tokens.filter((token) => haystack.includes(token)).length;
            isMatch = hits / tokens.length >= 0.6;
        }

        if (isMatch) matched.push(label);
        else missing.push(label);
    }

    const total = matched.length + missing.length;
    const ratio = total > 0 ? matched.length / total : 0;
    const score = total > 0 ? clampScore(ratio * 100) : 0;

    return { matched, missing, ratio, score };
};

/** Ambang keputusan lokal (0-100) untuk fallback evaluasi tanpa layanan AI. */
const LOCAL_DECISION_THRESHOLD = 60;

/**
 * Mendeteksi apakah response layanan AI memakai rubrik template F&B /
 * "Operational Staff" yang tidak relevan dengan lowongan (mis. lowongan
 * "Software Engineer" tetapi matched/missing skill berbicara "Customer Service",
 * "Food Handling", "POS System"). Deteksi hanya aktif bila penanda template
 * muncul pada response AI TANPA disebutkan oleh lowongan itu sendiri
 * (judul/deskripsi/persyaratan), sehingga hasil posisi F&B asli yang memang
 * relevan tidak keliru ditimpa.
 */
const looksLikeFnbTemplateResponse = (
    data: ScreeningApiResponse,
    jobContextText: string
): boolean => {
    const responseText = normalizeForMatch(
        [
            ...toStringArray(data.matched_skills),
            ...toStringArray(data.missing_skills),
            ...toStringArray(data.highlights),
            ...toStringArray(data.reasons),
            ...toStringArray(data.decision_reasons),
            toStringValue(data.summary),
            toStringValue(data.ringkasan_cv),
            toStringValue(data.catatan_kecocokan),
            toStringValue(data.job_position),
        ].join(' ')
    );
    const jobText = normalizeForMatch(jobContextText);

    // Sinyal utama: penanda khas F&B muncul pada response AI tetapi TIDAK
    // disebutkan oleh lowongan itu sendiri.
    const strongHits = FNB_STRONG_MARKERS.filter(
        (marker) => responseText.includes(marker) && !jobText.includes(marker)
    );
    if (strongHits.length === 0) return false;

    const responseHits = FNB_RUBRIC_MARKERS.filter((marker) => responseText.includes(marker));
    if (responseHits.length < 2) return false;

    const jobHits = responseHits.filter((marker) => jobText.includes(marker));

    // Template F&B dianggap "salah" bila lowongan sendiri TIDAK menyebutkan
    // penanda tersebut (toleransi maksimum 1 penanda yang kebetulan sama).
    return jobHits.length <= 1;
};

/**
 * Membangun `ScreeningOutcome` dari evaluasi skill LOKAL (fallback) dengan
 * merangkai response sintetis lalu melewatinya ke `normalizeScreeningResponse`
 * agar bentuk hasilnya identik dengan hasil dari layanan AI.
 */
const buildLocalOutcome = (params: {
    jobTitle: string;
    jobRequirements: string;
    evaluation: LocalSkillEvaluation;
    mode: string;
    reason: string;
}): ScreeningOutcome => {
    const { evaluation } = params;
    const total = evaluation.matched.length + evaluation.missing.length;
    const decision = evaluation.score >= LOCAL_DECISION_THRESHOLD ? 'DITERIMA' : 'DITOLAK';
    const summary =
        `${params.reason} Skor dihitung lokal dari kecocokan ` +
        `${evaluation.matched.length}/${total} butir skill/kualifikasi lowongan ` +
        `"${params.jobTitle}" terhadap isi CV/kandidat.`;

    const synthetic: ScreeningApiResponse = {
        score: evaluation.score,
        decision,
        decision_threshold: LOCAL_DECISION_THRESHOLD,
        matched_skills: evaluation.matched,
        missing_skills: evaluation.missing,
        sub_scores: {
            skill_match: evaluation.ratio,
            n_matched: evaluation.matched.length,
            n_missing: evaluation.missing.length,
        },
        summary,
        job_position: params.jobTitle,
        mode: params.mode,
        model_version: 'local-skill-match',
    };

    return normalizeScreeningResponse(synthetic, {
        jobTitle: params.jobTitle,
        jobRequirements: params.jobRequirements,
    });
};

/**
 * Memanggil layanan MOI Screening FastAPI.
 *
 * Mengembalikan `ScreeningOutcome` saat sukses, atau `null` bila service tidak
 * dikonfigurasi. Fungsi ini tidak pernah melempar error sehingga pemanggil
 * (mis. `POST /api/applications`) tetap sukses walau screening gagal.
 *
 * Data lowongan SELALU diambil segar dari database memakai `jobId` lamaran agar
 * deskripsi & kualifikasi terbaru (hasil edit HRD) yang dipakai AI — bukan nilai
 * lama yang dikirim pemanggil.
 *
 * `job_id` dikirim DINAMIS via `buildDynamicJobId`: kode resmi MOI hanya dipakai
 * bila judul lowongan memang cocok; posisi non-F&B memakai slug dari `job.title`
 * sehingga layanan AI TIDAK memuat rubrik hardcoded F&B ("Customer Service",
 * "Food Handling", "POS System", "Teamwork", "SMA/SMK").
 *
 * Bila layanan AI membalas HTTP non-2xx, timeout, gagal terhubung, atau tetap
 * mengembalikan rubrik template F&B yang tidak relevan, hasil digantikan
 * evaluasi skill LOKAL berbasis `required_skills` lowongan + isi CV kandidat
 * (`evaluateRequiredSkillsLocally`) agar gap & skor tetap mencerminkan kecocokan
 * skill lowongan di database (mode `local-skill-match`).
 */
export const requestScreening = async (
    candidate: ScreeningCandidateInput,
    jobTitle?: string | null,
    jobId?: string | null
): Promise<ScreeningOutcome | null> => {
    const baseUrl = resolveScreeningBaseUrl();
    const apiKey = process.env['SCREENING_API_KEY'] ?? '';

    if (!baseUrl) {
        console.warn(
            'Screening dilewati: MOI_SCREENING_API_URL / SCREENING_BASE_URL belum dikonfigurasi.'
        );
        return null;
    }

    // Ambil lowongan terbaru dari DB; nilai dari DB diprioritaskan di atas nilai
    // yang dikirim pemanggil agar perubahan deskripsi/kualifikasi selalu terbaca.
    const freshJob = await fetchFreshJob(jobId);

    const desiredPosition =
        String(candidate.desiredPosition ?? jobTitle ?? freshJob?.title ?? '').trim() ||
        'Posisi Pekerjaan';

    const resolvedJobTitle =
        String(freshJob?.title ?? jobTitle ?? desiredPosition).trim() || desiredPosition;
    const jobDescription = String(freshJob?.description ?? candidate.jobDescription ?? '').trim();
    const jobRequirements = String(freshJob?.requirements ?? candidate.jobRequirements ?? '').trim();
    const skills = Array.isArray(candidate.skills)
        ? candidate.skills.map((s) => String(s).trim()).filter((s) => s.length > 0).slice(0, 50)
        : [];
    const certifications = Array.isArray(candidate.certifications)
        ? candidate.certifications.map((s) => String(s).trim()).filter((s) => s.length > 0).slice(0, 20)
        : [];

    // Kirim SELURUH konteks pelamar & lowongan: judul posisi, deskripsi pekerjaan,
    // kualifikasi/persyaratan, teks hasil ekstraksi CV PDF, dan surat lamaran.
    // Field konteks tambahan diletakkan di dalam `candidate` karena skema layanan
    // mengizinkan `additionalProperties` sehingga aman untuk penilaian mendalam.
    // Daftar `required_skills` DINAMIS yang diturunkan dari persyaratan &
    // deskripsi lowongan di database. Tidak pernah memakai template hardcoded
    // (mis. "Customer Service", "Food Handling", "POS System", "Teamwork")
    // selama data lowongan tersedia.
    const requiredSkills = extractRequiredSkills(jobRequirements, jobDescription);

    // Evaluasi skill LOKAL berbasis `required_skills` lowongan vs isi teks CV +
    // skill kandidat. Dipakai sebagai fallback bila layanan AI tidak dapat
    // dihubungi / membalas error / mengembalikan rubrik template F&B yang tidak
    // relevan, sehingga gap & skor tetap mencerminkan kecocokan skill lowongan.
    const localEvaluation = evaluateRequiredSkillsLocally({
        requiredSkills,
        candidateSkills: skills,
        cvText: candidate.cvText,
        coverLetter: candidate.coverLetter,
    });

    // Fallback lokal hanya bermakna bila ada skill wajib lowongan yang bisa
    // dicocokkan; tanpa itu kembalikan `null` (biarkan pemanggil menandai gagal).
    const localFallbackOutcome = (reason: string): ScreeningOutcome | null => {
        if (requiredSkills.length === 0) return null;

        console.warn(
            `MOI Screening AI tidak menghasilkan penilaian yang dapat dipakai untuk ` +
                `"${resolvedJobTitle}" (${reason}). Memakai evaluasi skill lokal: ` +
                `skor ${localEvaluation.score}/100, cocok ${localEvaluation.matched.length}/${requiredSkills.length} skill wajib.`
        );

        return buildLocalOutcome({
            jobTitle: resolvedJobTitle,
            jobRequirements,
            evaluation: localEvaluation,
            mode: 'local-skill-match',
            reason,
        });
    };

    const payload = {
        // `job_id` DINAMIS: jika judul tidak cocok posisi resmi MOI, JANGAN pakai
        // kode F&B (mis. MOI-OPS-01/"Operational Staff"). Pakai slug dinamis dari
        // `job.title` (fallback `job.id`) agar layanan AI tidak memuat rubrik
        // hardcoded F&B untuk posisi non-F&B.
        job_id: buildDynamicJobId(resolvedJobTitle, jobId),
        // Field posisi/peran SELALU dibangun dari `job.title` lowongan tersebut
        // (bukan nilai hardcoded seperti "Operational Staff").
        position: resolvedJobTitle,
        role: resolvedJobTitle,
        job_title: resolvedJobTitle,
        // Deskripsi & persyaratan dibangun dari `job.description`/`job.requirements`,
        // disertai alias agar kompatibel dengan skema layanan AI.
        description: jobDescription || null,
        job_description: jobDescription || null,
        requirements: jobRequirements || null,
        qualifications: jobRequirements || null,
        job_requirements: jobRequirements || null,
        // Skill wajib lowongan (alias `required_skills`/`skills`) dari DB.
        required_skills: requiredSkills,
        skills: requiredSkills,
        candidate: {
            candidate_id: candidate.candidateId ?? null,
            full_name: candidate.fullName,
            email: candidate.email ?? null,
            education: candidate.education ?? null,
            desired_position: desiredPosition,
            experience_years: typeof candidate.experienceYears === 'number' ? candidate.experienceYears : 0,
            skills,
            n_skills: skills.length,
            certifications,
            n_certs: certifications.length,
            category: candidate.category ?? null,
            previous_industry: candidate.previousIndustry ?? null,
            // Konteks tambahan untuk penilaian mendalam.
            job_title: resolvedJobTitle,
            job_description: jobDescription || null,
            job_requirements: jobRequirements || null,
            cv_text: candidate.cvText ? String(candidate.cvText).slice(0, 15_000) : null,
            cover_letter: candidate.coverLetter ? String(candidate.coverLetter).slice(0, 5_000) : null,
        },
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), SCREENING_TIMEOUT_MS);

    try {
        const response = await fetch(`${baseUrl}/screen`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-API-Key': apiKey,
            },
            body: JSON.stringify(payload),
            signal: controller.signal,
        });

        if (!response.ok) {
            // Detail error dari Railway dicetak agar akar masalah (mis. API key
            // invalid / 401) langsung terlihat. Body error tidak memuat PII kandidat.
            let errorBody = '';
            try {
                errorBody = (await response.text()).trim();
            } catch {
                errorBody = '<body response tidak dapat dibaca>';
            }

            console.error(
                `MOI Screening AI gagal: HTTP ${response.status} ${response.statusText} pada POST ${baseUrl}/screen. ` +
                    `Body: ${errorBody.slice(0, 1000) || '<kosong>'}`
            );

            if (response.status === 401 || response.status === 403) {
                console.error(
                    'MOI Screening AI menolak autentikasi: header X-API-Key tidak valid/tidak diterima. ' +
                        'Periksa nilai SCREENING_API_KEY di .env terhadap konfigurasi layanan Railway.'
                );
            }

            return localFallbackOutcome('layanan AI membalas HTTP non-2xx');
        }

        const data = (await response.json()) as ScreeningApiResponse;
        const jobContextText = [resolvedJobTitle, jobDescription, jobRequirements].join(' \n ');

        // Bila layanan AI mengembalikan rubrik template F&B ("Customer Service",
        // "Food Handling", "POS System", "Teamwork", "SMA/SMK") untuk lowongan
        // non-F&B, ganti dengan evaluasi skill lokal berbasis `required_skills`
        // lowongan di database agar gap & skor tetap relevan.
        if (looksLikeFnbTemplateResponse(data, jobContextText)) {
            const fallback = localFallbackOutcome(
                'layanan AI memakai rubrik template F&B yang tidak relevan'
            );
            if (fallback) return fallback;

            // Bila lowongan tidak punya skill wajib untuk dievaluasi lokal, pakai
            // hasil AI apa adanya (upaya terakhir, daripada gagal total).
            console.warn(
                `Rubrik template F&B terdeteksi untuk "${resolvedJobTitle}", tetapi tidak ada ` +
                    'skill wajib lowongan untuk evaluasi lokal. Memakai hasil AI apa adanya.'
            );
        }

        return normalizeScreeningResponse(data, { jobTitle: resolvedJobTitle, jobRequirements });
    } catch (error) {
        const isTimeout = error instanceof Error && error.name === 'AbortError';

        if (isTimeout) {
            console.error(
                `MOI Screening AI timeout setelah ${SCREENING_TIMEOUT_MS / 1000} detik pada POST ${baseUrl}/screen.`
            );
        } else {
            console.error(
                `MOI Screening AI tidak dapat dihubungi pada POST ${baseUrl}/screen:`,
                error instanceof Error ? `${error.name}: ${error.message}` : error
            );
            if (error instanceof Error && error.cause) {
                console.error('Penyebab (cause) kegagalan koneksi screening:', error.cause);
            }
        }

        return localFallbackOutcome(
            isTimeout ? 'layanan AI timeout' : 'layanan AI tidak dapat dihubungi'
        );
    } finally {
        clearTimeout(timeoutId);
    }
};
