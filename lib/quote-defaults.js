const BUCKET = "provider-quote-defaults";
const MAX_IMAGE_BYTES = 300 * 1024;

function readSettings(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("견적서 기본 설정을 확인해주세요.");
  return {
    footer: String(value.footer || "").trim().slice(0, 1200),
    template: ["classic", "navy", "plain", "minimal-green", "premium-proposal", "itemized-spec"].includes(value.template) ? value.template : "classic",
    font: ["sans", "serif"].includes(value.font) ? value.font : "sans",
    logo: validateImage(value.logo),
    stamp: validateImage(value.stamp),
  };
}

function validateImage(value) {
  if (!value) return "";
  const match = typeof value === "string" && value.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (match && match[2].length % 4 === 0 && Buffer.byteLength(match[2], "base64") <= MAX_IMAGE_BYTES) {
    const bytes = Buffer.from(match[2], "base64");
    const valid = {
      png: bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
      jpeg: bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")),
      webp: bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP",
    };
    if (valid[match[1]]) return value;
  }
  throw new Error("로고와 직인은 300KB 이하의 PNG, JPG, WebP 이미지만 저장할 수 있습니다.");
}

async function quoteDefaultsRequest(base, ownerId, settings) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const upload = settings !== undefined;
  const prefix = upload ? "object" : "object/authenticated";
  const path = `${base}/storage/v1/${prefix}/${BUCKET}/${encodeURIComponent(ownerId)}.json`;
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  if (upload) {
    headers["Content-Type"] = "application/json";
    headers["x-upsert"] = "true";
  }
  const response = await fetch(path, {
    method: upload ? "POST" : "GET",
    headers,
    body: upload ? JSON.stringify(settings) : undefined,
    redirect: "error",
  });
  if (response.ok) return upload ? settings : readSettings(await response.json());
  const error = await response.json().catch(() => ({}));
  if (!upload && (error.code === "NoSuchKey" || (String(error.statusCode) === "404" && error.error === "not_found" && /object/i.test(error.message)))) return null;
  throw new Error("견적서 기본 설정 저장소에 연결하지 못했습니다.");
}

module.exports = { quoteDefaultsRequest, readSettings };
