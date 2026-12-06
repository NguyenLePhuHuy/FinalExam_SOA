/** Vòng đời đơn ứng tuyển chuẩn: APPLIED → PARSING → SCREENING → INTERVIEW → OFFERED → HIRED / REJECTED */
export const STATUSES = ['APPLIED', 'PARSING', 'SCREENING', 'INTERVIEW', 'OFFERED', 'HIRED', 'REJECTED'];

export const TRANSITIONS = {
  APPLIED: ['PARSING', 'REJECTED'],
  PARSING: ['SCREENING', 'REJECTED'],
  SCREENING: ['INTERVIEW', 'REJECTED'],
  INTERVIEW: ['OFFERED', 'REJECTED'],
  OFFERED: ['HIRED', 'REJECTED'],
  HIRED: [],
  REJECTED: [],
};

export const canTransition = (from, to) => TRANSITIONS[from]?.includes(to);

/** Chuẩn hoá tên kỹ năng để so khớp: "Node.js" == "nodejs" == "node js" */
export const normalizeSkill = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9+#]/g, '');

/**
 * Điểm khớp JD (0-100):
 *  - 80% kỹ năng: tỉ lệ kỹ năng yêu cầu của Job xuất hiện trong CV
 *  - 20% kinh nghiệm: số năm kinh nghiệm so với yêu cầu tối thiểu
 */
export function computeMatching(parsed, jobSkills = [], minExperienceYears = 0) {
  const cvSkills = new Set((parsed.skills || []).map(normalizeSkill));
  const matched = jobSkills.filter((s) => cvSkills.has(normalizeSkill(s)));
  const missing = jobSkills.filter((s) => !cvSkills.has(normalizeSkill(s)));
  const skillRatio = jobSkills.length ? matched.length / jobSkills.length : 1;
  const exp = Number(parsed.experience_years) || 0;
  const expRatio = minExperienceYears > 0 ? Math.min(1, exp / minExperienceYears) : 1;
  const score = Math.round((skillRatio * 80 + expRatio * 20) * 10) / 10;
  return { score, matched, missing, skillRatio, expRatio };
}
