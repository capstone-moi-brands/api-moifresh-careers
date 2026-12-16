/**
 * Service analisis CV: mengekstraksi teks dari berkas CV (PDF/DOCX/TXT) dan
 * menurunkan profil kandidat terstruktur (pendidikan, skill, pengalaman) dari
 * teks CV + data form pelamaran.
 *
 * Tujuan: memberi layanan AI screening konteks yang kaya & terstruktur sehingga
 * skor dan analisis yang dihasilkan jauh lebih relevan dibanding hanya mengirim
 * nama kandidat.
 *
 * Catatan:
 * - Semua fungsi bersifat best-effort dan TIDAK PERNAH melempar error; bila
 *   ekstraksi gagal, dikembalikan nilai kosong agar proses pelamaran tetap jalan.
 * - Ekstraksi PDF memakai `zlib` bawaan Node (tanpa dependensi tambahan) dan
 *   hanya menangani PDF berbasis teks. PDF hasil scan (gambar) menghasilkan teks
 *   kosong, bukan sampah biner.
 */

import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

/** Batas panjang teks CV yang dikirim ke layanan AI (mencegah payload raksasa). */
const MAX_CV_TEXT_LENGTH = 15_000;

/** Batas ukuran berkas yang mau diproses (5 MB). */
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

export interface CandidateProfile {
    /** Pendidikan tertinggi yang terdeteksi (mis. "S1", "D3", "SMA/SMK"). */
    education: string | null;
    /** Daftar skill relevan yang terdeteksi dari CV/form pelamaran. */
    skills: string[];
    /** Perkiraan jumlah tahun pengalaman kerja. */
    experienceYears: number;
    /** Daftar sertifikasi yang terdeteksi (nama bebas). */
    certifications: string[];
}

export interface BuildCandidateProfileInput {
    cvText?: string | null;
    qualification?: string | null;
    coverLetter?: string | null;
    jobRequirements?: string | null;
    jobDescription?: string | null;
}

/**
 * Kosakata skill beserta aliasnya. Berbasis daftar `required_skills` resmi
 * layanan MOI Screening (endpoint `/jobs`) ditambah variasi umum bahasa
 * Indonesia/Inggris agar pencocokan dari teks CV lebih toleran.
 */
const SKILL_DICTIONARY: ReadonlyArray<{ canonical: string; aliases: string[] }> = [
    { canonical: 'Customer Service', aliases: ['customer service', 'pelayanan pelanggan', 'customer care', 'melayani pelanggan', 'pelayanan konsumen'] },
    { canonical: 'Food Handling', aliases: ['food handling', 'food handler', 'penanganan makanan', 'higienitas pangan', 'kebersihan pangan'] },
    { canonical: 'POS System', aliases: ['pos system', 'point of sale', 'mesin kasir', 'kasir', 'mesin edc'] },
    { canonical: 'Teamwork', aliases: ['teamwork', 'team work', 'kerja sama tim', 'kerjasama tim', 'bekerja dalam tim'] },
    { canonical: 'Team Leadership', aliases: ['team leadership', 'leadership', 'kepemimpinan', 'memimpin tim', 'team lead'] },
    { canonical: 'Inventory Management', aliases: ['inventory management', 'manajemen inventaris', 'manajemen stok', 'stock opname', 'pengelolaan stok', 'persediaan'] },
    { canonical: 'Inventory Control', aliases: ['inventory control', 'kontrol inventaris', 'kontrol stok', 'pengendalian persediaan'] },
    { canonical: 'Cost Control', aliases: ['cost control', 'pengendalian biaya', 'kontrol biaya', 'efisiensi biaya'] },
    { canonical: 'Food Safety', aliases: ['food safety', 'keamanan pangan', 'sanitasi pangan'] },
    { canonical: 'HACCP', aliases: ['haccp'] },
    { canonical: 'Attention to Detail', aliases: ['attention to detail', 'ketelitian', 'teliti', 'detail oriented', 'detail-oriented'] },
    { canonical: 'Auditing', aliases: ['auditing', 'audit internal', 'auditor', 'audit'] },
    { canonical: 'Procurement', aliases: ['procurement', 'pengadaan', 'purchasing', 'pembelian'] },
    { canonical: 'Microsoft Excel', aliases: ['microsoft excel', 'ms excel', 'excel', 'spreadsheet', 'google sheets'] },
    { canonical: 'Accounting', aliases: ['accounting', 'akuntansi', 'pembukuan', 'jurnal keuangan'] },
    { canonical: 'Accounts Payable', aliases: ['accounts payable', 'hutang usaha', 'utang usaha', 'account payable'] },
    { canonical: 'Market Research', aliases: ['market research', 'riset pasar', 'riset pemasaran', 'survei pasar'] },
    { canonical: 'Branding', aliases: ['branding', 'manajemen merek', 'brand management', 'membangun merek'] },
    { canonical: 'Strategic Planning', aliases: ['strategic planning', 'perencanaan strategis', 'strategi bisnis', 'rencana strategis'] },
    { canonical: 'Social Media Marketing', aliases: ['social media marketing', 'pemasaran media sosial', 'social media', 'media sosial', 'sosmed', 'instagram', 'tiktok', 'facebook ads'] },
    { canonical: 'Canva', aliases: ['canva'] },
    { canonical: 'Communication', aliases: ['communication', 'komunikasi', 'public speaking', 'presentasi'] },
    { canonical: 'Negotiation', aliases: ['negotiation', 'negosiasi', 'bernegosiasi'] },
    { canonical: 'Lead Generation', aliases: ['lead generation', 'prospek', 'leads', 'cold calling'] },
    { canonical: 'Recruitment', aliases: ['recruitment', 'rekrutmen', 'merekrut', 'talent acquisition'] },
    { canonical: 'Payroll', aliases: ['payroll', 'penggajian', 'gaji'] },
    { canonical: 'HRIS', aliases: ['hris', 'hr information system', 'sistem informasi sdm'] },
    { canonical: 'Employee Relations', aliases: ['employee relations', 'hubungan karyawan', 'hubungan industrial'] },
    { canonical: 'Time Management', aliases: ['time management', 'manajemen waktu', 'mengatur waktu'] },
    { canonical: 'Problem Solving', aliases: ['problem solving', 'pemecahan masalah', 'penyelesaian masalah'] },
];

/** Mendekode string literal PDF (menangani escape standar + oktal). */
const decodePdfLiteralString = (value: string): string => {
    let out = '';
    for (let i = 0; i < value.length; i++) {
        const c = value[i];
        if (c !== '\\') {
            out += c;
            continue;
        }

        const next = value[i + 1];
        if (next === undefined) break;

        switch (next) {
            case 'n': out += '\n'; i++; break;
            case 'r': out += '\r'; i++; break;
            case 't': out += '\t'; i++; break;
            case 'b': out += '\b'; i++; break;
            case 'f': out += '\f'; i++; break;
            case '(': out += '('; i++; break;
            case ')': out += ')'; i++; break;
            case '\\': out += '\\'; i++; break;
            case '\r': i++; if (value[i + 1] === '\n') i++; break;
            case '\n': i++; break;
            default: {
                if (next >= '0' && next <= '7') {
                    let octal = next;
                    let j = i + 2;
                    while (octal.length < 3 && j < value.length && value[j] >= '0' && value[j] <= '7') {
                        octal += value[j];
                        j++;
                    }
                    out += String.fromCharCode(parseInt(octal, 8));
                    i = j - 1;
                } else {
                    out += next;
                    i++;
                }
            }
        }
    }
    return out;
};

/** Mengekstraksi teks tampil (`Tj`/`TJ`) dari satu content stream PDF. */
const extractTextFromContentStream = (content: string): string => {
    let out = '';
    let line = '';

    const flushLine = (): void => {
        const trimmed = line.replace(/[ \t]+/g, ' ').trim();
        if (trimmed) out += `${trimmed}\n`;
        line = '';
    };

    for (let i = 0; i < content.length; i++) {
        const c = content[i];

        if (c === '(') {
            let depth = 1;
            let raw = '';
            i++;
            while (i < content.length && depth > 0) {
                const ch = content[i];
                if (ch === '\\') {
                    raw += ch + (content[i + 1] ?? '');
                    i += 2;
                    continue;
                }
                if (ch === '(') depth++;
                else if (ch === ')') {
                    depth--;
                    if (depth === 0) break;
                }
                raw += ch;
                i++;
            }
            line += decodePdfLiteralString(raw);
            continue;
        }

        if (c === 'T' && (content[i + 1] === 'd' || content[i + 1] === 'D')) {
            flushLine();
            i++;
            continue;
        }
        if (c === 'T' && content[i + 1] === '*') {
            flushLine();
            i++;
            continue;
        }
        if (c === 'E' && content[i + 1] === 'T') {
            flushLine();
            i++;
            continue;
        }
    }

    flushLine();
    return out;
};

/** Membersihkan teks hasil ekstraksi: buang kontrol/karakter biner & tag bahasa. */
const sanitizeExtractedText = (text: string): string => {
    const cleaned = text
        .replace(/[^\x09\x0A\x0D\x20-\x7E\u00A0-\u024F]/g, ' ')
        .replace(/[a-z]{2}-[A-Z]{2}/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n');

    return cleaned
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
        .join('\n');
};

/** Memeriksa apakah sebuah stream benar-benar content stream teks (bukan biner/gambar). */
const looksLikeTextContentStream = (content: string): boolean => {
    if (!content.includes('BT') || !content.includes('ET')) return false;
    if (!/\bT[jJ]\b/.test(content)) return false;

    const sample = content.slice(0, 4000);
    if (sample.length === 0) return false;

    let printable = 0;
    for (let i = 0; i < sample.length; i++) {
        const code = sample.charCodeAt(i);
        if ((code >= 32 && code < 127) || code === 9 || code === 10 || code === 13) printable++;
    }
    return printable / sample.length > 0.85;
};

/** Inflate stream (FlateDecode); kembalikan `null` bila bukan stream terkompresi. */
const inflateStream = (buffer: Buffer): Buffer | null => {
    try {
        return zlib.inflateSync(buffer);
    } catch {
        try {
            return zlib.inflateRawSync(buffer);
        } catch {
            return null;
        }
    }
};

/** Ekstraksi teks dari buffer PDF (best-effort, tanpa dependensi eksternal). */
export const extractTextFromPdf = (buffer: Buffer): string => {
    const latin = buffer.toString('latin1');
    const streams: Buffer[] = [];
    const re = /stream\r?\n?/g;
    let match: RegExpExecArray | null;

    while ((match = re.exec(latin)) !== null) {
        const start = match.index + match[0].length;
        const end = latin.indexOf('endstream', start);
        if (end === -1) continue;
        streams.push(buffer.subarray(start, end));
        re.lastIndex = end;
    }

    let text = '';
    for (const raw of streams) {
        const data = inflateStream(raw) ?? raw;
        const content = data.toString('latin1');
        if (!looksLikeTextContentStream(content)) continue;
        text += `${extractTextFromContentStream(content)}\n`;
    }

    return sanitizeExtractedText(text).trim();
};

/** Menyelesaikan `cvUrl` menjadi path berkas lokal (mendukung `/uploads/...`). */
const resolveLocalCvPath = (cvUrl: string): string | null => {
    const value = cvUrl.trim();
    if (!value) return null;
    if (/^https?:\/\//i.test(value) || value.startsWith('data:')) return null;
    if (value.startsWith('file://')) {
        try {
            return path.normalize(new URL(value).pathname);
        } catch {
            return null;
        }
    }
    if (value.startsWith('/uploads/') || value.startsWith('uploads/')) {
        return path.join(process.cwd(), value.replace(/^\/+/, ''));
    }
    return path.isAbsolute(value) ? value : path.join(process.cwd(), value);
};

/**
 * Mengekstraksi teks CV dari `cvUrl`. Mendukung PDF (ekstraksi internal),
 * DOCX (dibaca mentah sebagai cadangan), dan TXT. Selalu mengembalikan string
 * (mungkin kosong) dan tidak pernah melempar error.
 */
export const extractCvText = async (cvUrl?: string | null): Promise<string> => {
    try {
        if (!cvUrl) return '';
        const filePath = resolveLocalCvPath(cvUrl);
        if (!filePath || !fs.existsSync(filePath)) return '';

        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size === 0 || stat.size > MAX_FILE_SIZE_BYTES) return '';

        const ext = path.extname(filePath).toLowerCase();
        const buffer = fs.readFileSync(filePath);

        let text = '';
        if (ext === '.pdf') {
            text = extractTextFromPdf(buffer);
        } else if (ext === '.txt' || ext === '.md') {
            text = buffer.toString('utf8');
        } else if (ext === '.docx' || ext === '.doc') {
            // DOCX adalah arsip ZIP; teks XML masih bisa "dibaca" best-effort untuk
            // dokumen tak terkompresi. Bila gagal, dikembalikan kosong.
            const inflated = inflateStream(buffer);
            text = sanitizeExtractedText((inflated ?? buffer).toString('latin1'));
        }

        return sanitizeExtractedText(text).slice(0, MAX_CV_TEXT_LENGTH);
    } catch {
        return '';
    }
};

const normalizeText = (value?: string | null): string => String(value ?? '').replace(/\s+/g, ' ').trim();

const detectEducation = (haystack: string): string | null => {
    const text = haystack.toLowerCase();
    const rules: ReadonlyArray<{ label: string; pattern: RegExp }> = [
        { label: 'S3', pattern: /\b(s3|doktor|doctor|ph\.?d|strata\s*3)\b/ },
        { label: 'S2', pattern: /\b(s2|magister|master|mba|m\.m|m\.si|m\.t|strata\s*2|pascasarjana)\b/ },
        { label: 'S1', pattern: /\b(s1|sarjana|bachelor|s\.kom|s\.e|s\.t|s\.pd|s\.ak|s\.si|strata\s*1)\b/ },
        { label: 'D4', pattern: /\b(d4|diploma\s*4|sarjana\s*terapan)\b/ },
        { label: 'D3', pattern: /\b(d3|diploma\s*3|ahli\s*madya)\b/ },
        { label: 'D2', pattern: /\b(d2|diploma\s*2)\b/ },
        { label: 'D1', pattern: /\b(d1|diploma\s*1)\b/ },
        { label: 'SMA/SMK', pattern: /\b(sma|smk|slta|ma|madrasah\s*aliyah|sekolah\s*menengah)\b/ },
    ];

    for (const rule of rules) {
        if (rule.pattern.test(text)) return rule.label;
    }
    return null;
};

const detectSkills = (haystack: string): string[] => {
    const text = haystack.toLowerCase();
    const found: string[] = [];

    for (const entry of SKILL_DICTIONARY) {
        if (entry.aliases.some((alias) => text.includes(alias))) {
            found.push(entry.canonical);
        }
    }

    return Array.from(new Set(found));
};

const detectExperienceYears = (haystack: string): number => {
    const text = haystack.toLowerCase();
    let maxYears = 0;

    const patterns: RegExp[] = [
        /(\d{1,2}(?:[.,]\d)?)\s*\+?\s*(?:tahun|thn|th)\b/g,
        /(\d{1,2}(?:[.,]\d)?)\s*\+?\s*(?:years?|yrs?)\b/g,
        /(?:pengalaman|experience)[^\d\n]{0,20}(\d{1,2}(?:[.,]\d)?)/g,
    ];

    for (const pattern of patterns) {
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(text)) !== null) {
            const value = Number(match[1].replace(',', '.'));
            if (Number.isFinite(value) && value > maxYears && value <= 40) {
                maxYears = value;
            }
        }
    }

    return Math.round(maxYears);
};

const detectCertifications = (haystack: string): string[] => {
    const text = haystack.toLowerCase();
    const markers = [
        'sertifikat',
        'sertifikasi',
        'certified',
        'certification',
        'certificate',
        'chrp',
        'bnsp',
        'toefl',
        'ielts',
        'microsoft certified',
    ];

    return markers.some((marker) => text.includes(marker)) ? ['Sertifikasi/kursus relevan'] : [];
};

/**
 * Membangun profil kandidat terstruktur dari teks CV + data form pelamaran.
 * `jobRequirements`/`jobDescription` dipakai sebagai konteks tambahan, namun
 * skill hanya dianggap dimiliki kandidat bila muncul pada teks milik kandidat
 * (CV/kualifikasi/surat lamaran) — bukan sekadar karena lowongan memintanya.
 */
export const buildCandidateProfile = (input: BuildCandidateProfileInput): CandidateProfile => {
    const candidateText = [input.cvText, input.qualification, input.coverLetter]
        .map((part) => normalizeText(part))
        .filter((part) => part.length > 0)
        .join('\n');

    const education = detectEducation(
        [input.qualification, input.cvText].map((part) => normalizeText(part)).join(' ')
    );
    const skills = detectSkills(candidateText);
    const experienceYears = detectExperienceYears(candidateText);
    const certifications = detectCertifications(candidateText);

    return { education, skills, experienceYears, certifications };
};

