import { Resend } from "resend";

export type EmailDecisionStatus = "INTERVIEW" | "ACCEPTED" | "REJECTED";

export interface ApplicationStatusEmailParams {
  to: string;
  applicantName: string;
  jobTitle: string;
  brandName?: string | null;
  department?: string | null;
  location?: string | null;
  status: EmailDecisionStatus;
}

export interface SentEmailResult {
  id: string;
  to: string;
  intendedTo: string;
  isTestingRedirect: boolean;
  from: string;
  subject: string;
  status: EmailDecisionStatus;
}

interface StatusTemplateConfig {
  badgeLabel: string;
  badgeBg: string;
  badgeColor: string;
  badgeBorder: string;
  headline: string;
  subject: (jobTitle: string, brandLabel: string) => string;
  leadParagraph: (
    applicantName: string,
    jobTitle: string,
    brandLabel: string,
  ) => string;
  closingParagraph: string;
}

const DEFAULT_RESEND_FROM = "MOI Fresh Recruitment <onboarding@resend.dev>";
const DEFAULT_RESEND_TEST_TO = "kevinalvarel12@gmail.com";

const isResendTestingSender = (from: string): boolean =>
  from.toLowerCase().includes("onboarding@resend.dev");

const resolveRecipientWithBoundary = (
  intendedRecipient: string,
  from: string,
): { recipient: string; isTestingRedirect: boolean } => {
  const explicitTestTo = process.env.RESEND_TEST_TO?.trim();
  const boundaryRecipient =
    explicitTestTo ||
    (isResendTestingSender(from) ? DEFAULT_RESEND_TEST_TO : "");

  if (!boundaryRecipient) {
    return { recipient: intendedRecipient, isTestingRedirect: false };
  }

  return {
    recipient: boundaryRecipient,
    isTestingRedirect:
      boundaryRecipient.toLowerCase() !== intendedRecipient.toLowerCase(),
  };
};

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const STATUS_TEMPLATE_CONFIG: Record<
  EmailDecisionStatus,
  StatusTemplateConfig
> = {
  INTERVIEW: {
    badgeLabel: "Tahap Wawancara",
    badgeBg: "#eff6ff",
    badgeColor: "#1d4ed8",
    badgeBorder: "#93c5fd",
    headline: "Undangan Tahap Wawancara",
    subject: (jobTitle, brandLabel) =>
      `Undangan Wawancara – ${jobTitle} (${brandLabel})`,
    leadParagraph: (applicantName, jobTitle, brandLabel) =>
      `Terima kasih telah melamar untuk posisi <strong>${escapeHtml(jobTitle)}</strong> di <strong>${escapeHtml(brandLabel)}</strong>. Setelah meninjau profil dan berkas Anda, kami mengundang Anda untuk melanjutkan ke tahap <strong>Wawancara</strong>.`,
    closingParagraph:
      "Mohon pastikan Anda memantau email dan nomor WhatsApp/HP yang terdaftar untuk koordinasi jadwal serta informasi teknis pelaksanaan wawancara. Apabila ada pertanyaan, silakan membalas email ini atau menghubungi tim HRD kami.",
  },
  ACCEPTED: {
    badgeLabel: "Diterima",
    badgeBg: "#f0fdf4",
    badgeColor: "#15803d",
    badgeBorder: "#86efac",
    headline: "Selamat! Lamaran Anda Diterima",
    subject: (jobTitle, brandLabel) =>
      `Selamat! Anda Diterima – ${jobTitle} (${brandLabel})`,
    leadParagraph: (applicantName, jobTitle, brandLabel) =>
      `Selamat kepada Saudara/i <strong>${escapeHtml(applicantName)}</strong>! Berdasarkan hasil seluruh rangkaian proses seleksi, kami dengan senang hati menyampaikan bahwa Anda dinyatakan <strong>Diterima</strong> untuk bergabung pada posisi <strong>${escapeHtml(jobTitle)}</strong> di <strong>${escapeHtml(brandLabel)}</strong>.`,
    closingParagraph:
      "Tim HRD kami akan segera menghubungi Anda untuk menyampaikan rincian penawaran kerja (offering), kelengkapan dokumen administrasi, serta jadwal onboarding. Kami menantikan kontribusi terbaik Anda bersama keluarga besar MOI Fresh.",
  },
  REJECTED: {
    badgeLabel: "Hasil Seleksi",
    badgeBg: "#f8fafc",
    badgeColor: "#1e3a8a",
    badgeBorder: "#bfdbfe",
    headline: "Pemberitahuan Hasil Seleksi Lamaran",
    subject: (jobTitle, brandLabel) =>
      `Informasi Hasil Seleksi – ${jobTitle} (${brandLabel})`,
    leadParagraph: (applicantName, jobTitle, brandLabel) =>
      `Terima kasih atas waktu, minat, dan antusiasme Saudara/i <strong>${escapeHtml(applicantName)}</strong> dalam mengikuti proses seleksi untuk posisi <strong>${escapeHtml(jobTitle)}</strong> di <strong>${escapeHtml(brandLabel)}</strong>. Setelah melalui pertimbangan dan evaluasi menyeluruh, dengan berat hati kami informasikan bahwa lamaran Anda <strong>belum dapat melanjutkan</strong> ke tahap berikutnya saat ini.`,
    closingParagraph:
      "Keputusan ini bukan cerminan akhir dari potensi Anda, melainkan penyesuaian terhadap kebutuhan posisi saat ini. Data profil Anda tetap kami apresiasi dan Anda dipersilakan melamar kembali pada kesempatan lowongan MOI Fresh lainnya yang sesuai di masa mendatang.",
  },
};

export const isEmailDecisionStatus = (
  value: string,
): value is EmailDecisionStatus =>
  value === "INTERVIEW" || value === "ACCEPTED" || value === "REJECTED";

const buildEmailContent = (
  params: ApplicationStatusEmailParams,
  testingNotice?: { intendedTo: string },
): { subject: string; html: string; text: string } => {
  const config = STATUS_TEMPLATE_CONFIG[params.status];
  const applicantName = params.applicantName.trim() || "Kandidat";
  const jobTitle = params.jobTitle.trim() || "Posisi Dilamar";
  const brandLabel = params.brandName?.trim() || "MOI Fresh";
  const department = params.department?.trim() || "";
  const location = params.location?.trim() || "";

  const subject = config.subject(jobTitle, brandLabel);

  const metaRows = [
    { label: "Posisi", value: jobTitle },
    { label: "Unit / Brand", value: brandLabel },
    ...(department ? [{ label: "Divisi", value: department }] : []),
    ...(location ? [{ label: "Lokasi", value: location }] : []),
  ];

  const metaTableRowsHtml = metaRows
    .map(
      (row) => `
            <tr>
              <td style="padding:6px 0;color:#64748b;font-size:13px;width:130px;vertical-align:top;">${escapeHtml(row.label)}</td>
              <td style="padding:6px 0;color:#1e293b;font-size:13px;font-weight:600;vertical-align:top;">${escapeHtml(row.value)}</td>
            </tr>`,
    )
    .join("");

  const testingBannerHtml = testingNotice
    ? `
          <div style="margin:0 0 18px 0;padding:10px 14px;background-color:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;font-size:12px;line-height:1.5;color:#065f46;">
            <strong>Mode Testing Resend:</strong> Email dialihkan ke email pengujian. Tujuan asli pelamar: <strong>${escapeHtml(testingNotice.intendedTo)}</strong>
          </div>`
    : "";

  const html = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#eff6ff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1e293b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#eff6ff;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #bfdbfe;box-shadow:0 12px 30px rgba(15,61,122,0.08);">
          <tr>
            <td style="background:linear-gradient(135deg,#0b3b75 0%,#1d4ed8 100%);padding:24px 28px;border-bottom:4px solid #22c55e;">
              <p style="margin:0;font-size:11px;letter-spacing:0.14em;text-transform:uppercase;color:#86efac;font-weight:700;">
                MOI Fresh · Careers Portal
              </p>
              <h1 style="margin:6px 0 0 0;font-size:20px;line-height:1.3;color:#ffffff;font-weight:700;">
                ${escapeHtml(config.headline)}
              </h1>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;background-color:#ffffff;">
              ${testingBannerHtml}
              <div style="margin-bottom:18px;">
                <span style="display:inline-block;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:700;background-color:${config.badgeBg};color:${config.badgeColor};border:1px solid ${config.badgeBorder};">
                  ${escapeHtml(config.badgeLabel)}
                </span>
              </div>

              <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#0f172a;">
                Yth. Saudara/i <strong>${escapeHtml(applicantName)}</strong>,
              </p>

              <p style="margin:0 0 18px 0;font-size:14px;line-height:1.7;color:#334155;">
                ${config.leadParagraph(applicantName, jobTitle, brandLabel)}
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:18px 0;padding:14px 16px;background-color:#f8fbff;border:1px solid #dbeafe;border-radius:12px;">
                ${metaTableRowsHtml}
              </table>

              <p style="margin:18px 0 0 0;font-size:14px;line-height:1.7;color:#334155;">
                ${escapeHtml(config.closingParagraph)}
              </p>

              <p style="margin:24px 0 0 0;font-size:14px;line-height:1.6;color:#0f172a;">
                Hormat kami,<br />
                <strong style="color:#0b3b75;">Tim Rekrutmen HRD ${escapeHtml(brandLabel)}</strong>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;background-color:#f8fbff;border-top:1px solid #dbeafe;text-align:center;">
              <p style="margin:0;font-size:12px;color:#475569;line-height:1.5;">
                Email ini dikirim secara resmi melalui Portal Karir MOI Fresh.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const plainLead =
    params.status === "INTERVIEW"
      ? `Terima kasih telah melamar untuk posisi ${jobTitle} di ${brandLabel}. Kami mengundang Anda untuk melanjutkan ke tahap Wawancara.`
      : params.status === "ACCEPTED"
        ? `Selamat! Anda dinyatakan Diterima untuk posisi ${jobTitle} di ${brandLabel}.`
        : `Terima kasih telah melamar untuk posisi ${jobTitle} di ${brandLabel}. Saat ini lamaran Anda belum dapat melanjutkan ke tahap berikutnya.`;

  const text = [
    ...(testingNotice
      ? [
          `[Mode Testing Resend] Tujuan asli pelamar: ${testingNotice.intendedTo}`,
          "",
        ]
      : []),
    `Yth. Saudara/i ${applicantName},`,
    "",
    plainLead,
    "",
    `Posisi: ${jobTitle}`,
    `Unit / Brand: ${brandLabel}`,
    ...(department ? [`Divisi: ${department}`] : []),
    ...(location ? [`Lokasi: ${location}`] : []),
    "",
    config.closingParagraph,
    "",
    `Hormat kami,`,
    `Tim Rekrutmen HRD ${brandLabel}`,
  ].join("\n");

  return { subject, html, text };
};

export const sendApplicationStatusEmail = async (
  params: ApplicationStatusEmailParams,
): Promise<SentEmailResult> => {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("Konfigurasi RESEND_API_KEY belum tersedia di server.");
  }

  const intendedRecipient = params.to.trim();
  if (!intendedRecipient) {
    throw new Error("Alamat email pelamar tidak tersedia.");
  }

  const from = process.env.RESEND_FROM?.trim() || DEFAULT_RESEND_FROM;
  const { recipient, isTestingRedirect } = resolveRecipientWithBoundary(
    intendedRecipient,
    from,
  );
  const { subject, html, text } = buildEmailContent(
    params,
    isTestingRedirect ? { intendedTo: intendedRecipient } : undefined,
  );

  const resend = new Resend(apiKey);
  const { data, error } = await resend.emails.send({
    from,
    to: [recipient],
    subject,
    html,
    text,
  });

  if (error) {
    throw new Error(error.message || "Resend gagal mengirim email.");
  }

  return {
    id: data?.id || "",
    to: recipient,
    intendedTo: intendedRecipient,
    isTestingRedirect,
    from,
    subject,
    status: params.status,
  };
};
