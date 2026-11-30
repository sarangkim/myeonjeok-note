const DEFAULT_ADMIN_EMAILS = [
  "77happycleaning@gmail.com",
  "hangstore77@gmail.com",
  "contact@happycleaning.co.kr",
];

function isAdminUser(user) {
  const email = String(user?.email || "").trim().toLowerCase();
  if (!email || email === "onlyghjr@gmail.com" || user?.id === readPartnerPilot()?.ownerId) return false;
  const configured = String(process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  return (configured.length ? configured : DEFAULT_ADMIN_EMAILS).includes(email);
}

function readPartnerPilot() {
  try {
    const config = JSON.parse(process.env.ESTIMATE_PILOT_PARTNER || "null");
    const slug = clampConfig(config?.slug, 41);
    const ownerId = clampConfig(config?.ownerUserId, 37).toLowerCase();
    const name = clampConfig(config?.name, 80);
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug) ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ownerId) || !name) return null;
    return { slug, ownerId, name, serviceArea: clampConfig(config.serviceArea, 120) };
  } catch {
    return null;
  }
}

function canReadPartnerInbox(user, profile) {
  return !!user?.id && user.id === readPartnerPilot()?.ownerId &&
    profile?.member_role === "provider" && profile.provider_status === "approved";
}

function clampConfig(value, max) {
  return String(value || "").trim().slice(0, max);
}

module.exports = { isAdminUser, readPartnerPilot, canReadPartnerInbox };
