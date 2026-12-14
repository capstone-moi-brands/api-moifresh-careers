/**
 * Service helper untuk layanan MOI Screening (FastAPI).
 *
 * Tugas:
 * - Memetakan judul/posisi lowongan -> kode resmi MOI (MOI-OPS-01, dst).
 * - Memanggil endpoint `POST ${SCREENING_BASE_URL}/screen` (atau `MOI_SCREENING_API_URL`)
 *   dengan header `X-API-Key`.
 * - Menormalkan response JSON agar mudah disimpan ke Prisma.
 *
 * Catatan keamanan:
 * - `SCREENING_API_KEY` HANYA dikirim sebagai header `X-API-Key` dan tidak
 *   pernah ditulis ke log.
 * - Tidak ada PII mentah kandidat (nama, dsb.) yang dicatat ke log.
 */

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

/** Fallback bila judul lowongan tidak dikenali. */
const DEFAULT_MOI_JOB_ID: MoiJobId = 'MOI-OPS-01';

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
 * Mengembalikan `MOI-OPS-01` bila tidak ada yang cocok.
 */
export const mapJobTitleToMoiJobId = (jobTitle?: string | null): MoiJobId => {
    const title = String(jobTitle ?? '').trim();
    if (!title) return DEFAULT_MOI_JOB_ID;

    for (const rule of JOB_ID_RULES) {
        if (rule.patterns.some((pattern) => pattern.test(title))) return rule.id;
    }

    return DEFAULT_MOI_JOB_ID;
};

export interface ScreeningCandidateInput {
    candidateId?: string | null;
    fullName: string;
    education?: string | null;
    desiredPosition?: string | null;
}

/** Bentuk response JSON dari FastAPI `/screen` (semua field opsional agar tahan variasi). */
export interface ScreeningApiResponse {
    score?: unknown;
    decision?: unknown;
    decision_threshold?: unknown;
    decision_reasons?: unknown;
    summary?: unknown;
    matched_skills?: unknown;
    missing_skills?: unknown;
    reasons?: unknown;
    highlights?: unknown;
    ringkasan_cv?: unknown;
    catatan_kecocokan?: unknown;
}

export interface ScreeningOutcome {
    aiScore: number;
    aiInsight: string;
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

/**
 * Menormalkan response FastAPI menjadi `{ aiScore, aiInsight }` yang siap
 * disimpan ke kolom `ScreeningResult` (aiScore + aiInsight).
 */
export const normalizeScreeningResponse = (data: ScreeningApiResponse): ScreeningOutcome => {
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
    const threshold = toNumber(data.decision_threshold);
    const decisionReasons = toStringArray(data.decision_reasons);
    const reasons = toStringArray(data.reasons);
    const highlights = toStringArray(data.highlights);
    const matchedSkills = toStringArray(data.matched_skills);
    const missingSkills = toStringArray(data.missing_skills);

    const parts: string[] = [];
    if (summary) parts.push(summary);
    if (ringkasanCv && ringkasanCv !== summary) parts.push(`Ringkasan CV: ${ringkasanCv}`);
    if (decision) {
        parts.push(
            threshold !== null ? `Keputusan: ${decision} (ambang ${threshold})` : `Keputusan: ${decision}`
        );
    }
    const combinedReasons = unique([...decisionReasons, ...reasons]);
    if (combinedReasons.length > 0) parts.push(`Alasan: ${combinedReasons.join('; ')}`);
    if (highlights.length > 0) parts.push(`Poin utama: ${highlights.join('; ')}`);
    if (matchedSkills.length > 0) parts.push(`Skill cocok: ${matchedSkills.join(', ')}`);
    if (missingSkills.length > 0) parts.push(`Skill belum terpenuhi: ${missingSkills.join(', ')}`);
    if (catatanKecocokan) parts.push(catatanKecocokan);

    const aiInsight =
        parts.join('\n').trim() || 'Hasil screening tidak menyertakan ringkasan naratif.';

    return { aiScore, aiInsight, raw: data };
};

/**
 * Memanggil layanan MOI Screening FastAPI.
 *
 * Mengembalikan `ScreeningOutcome` saat sukses, atau `null` bila service
 * tidak dikonfigurasi, timeout, membalas status non-2xx, atau gagal terhubung.
 * Fungsi ini tidak pernah melempar error sehingga pemanggil (mis.
 * `POST /api/applications`) tetap sukses walau screening gagal.
 */
export const requestScreening = async (
    candidate: ScreeningCandidateInput,
    jobTitle?: string | null
): Promise<ScreeningOutcome | null> => {
    const baseUrl = resolveScreeningBaseUrl();
    const apiKey = process.env['SCREENING_API_KEY'] ?? '';

    if (!baseUrl) {
        console.warn(
            'Screening dilewati: MOI_SCREENING_API_URL / SCREENING_BASE_URL belum dikonfigurasi.'
        );
        return null;
    }

    const desiredPosition =
        String(candidate.desiredPosition ?? jobTitle ?? '').trim() || 'Posisi Pekerjaan';

    const payload = {
        job_id: mapJobTitleToMoiJobId(jobTitle ?? desiredPosition),
        candidate: {
            candidate_id: candidate.candidateId ?? null,
            full_name: candidate.fullName,
            education: candidate.education ?? null,
            experience_years: 0,
            skills: [] as string[],
            n_skills: 0,
            n_certs: 0,
            desired_position: desiredPosition,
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

            return null;
        }

        const data = (await response.json()) as ScreeningApiResponse;
        return normalizeScreeningResponse(data);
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

        return null;
    } finally {
        clearTimeout(timeoutId);
    }
};
