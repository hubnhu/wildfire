import projects from '../data/projects.json' with { type: 'json' };
import initiators from '../data/initiators.json' with { type: 'json' };
import site from '../data/site.json' with { type: 'json' };
import roles from '../data/roles.json' with { type: 'json' };
import collaboration from '../data/collaboration.json' with { type: 'json' };
import terms from '../data/terms/current.json' with { type: 'json' };

export { projects, initiators, site, terms, roles, collaboration };
export const publishedProjects = (items = projects) => items.filter((project) => project.published);
export const initiatorProjects = (slug, items = projects) => publishedProjects(items).filter((project) => project.initiator === slug);
export const termsVersion = terms.version;
export const termsLabel = termsVersion || site.termsDraftLabel;
export const statusOptions = { student: '在校学生', switch: '已经工作，想转行', other: '其他' };
// The two kinds of help a submitted project can ask for, and the size limit of its one optional file.
export const supportOptions = { lead: '有项目想法，希望有人协助牵头推进。', partners: '自己能够牵头推进，希望找到感兴趣的参与伙伴。' };
export const submissionFileMaxMb = 10;
export const roleNames = Object.fromEntries(roles.map(({ id, name }) => [id, name]));
export const applicationProjectOptions = (items = projects) => publishedProjects(items);
export const applicationProjects = (items = projects) => publishedProjects(items).filter(canApplyToProject);
export const founder = initiators.find((initiator) => initiator.slug === site.founder);

export function getRoleCounts(position) {
  return {
    filledCount: position.filledCount ?? 0,
    requiredCount: position.requiredCount ?? 4,
  };
}

export function getRoleRecruitmentText(position) {
  const { filledCount, requiredCount } = getRoleCounts(position);
  return `${roleNames[position.role]}（${filledCount}/${requiredCount}）`;
}

export function isRoleFull(position) {
  const { filledCount, requiredCount } = getRoleCounts(position);
  return filledCount >= requiredCount;
}

export function isProjectFull(project) {
  return project.roles.length > 0 && project.roles.every(isRoleFull);
}

export function canApplyToProject(project) {
  return project.published && !isProjectFull(project);
}

const characters = (text) => Array.from(new Intl.Segmenter('zh', { granularity: 'grapheme' }).segment(text), ({ segment }) => segment);

// Characters drawn at full width by the site's Chinese fonts: CJK scripts, full-width
// punctuation, the Chinese quotes, dashes and middle dot, and emoji.
const fullWidth = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303f\uff01-\uff60\uffe0-\uffe6\u00b7\u2014\u2018\u2019\u201c\u201d\u2026\p{Extended_Pictographic}]/u;

// Full-width characters count 1.5 and all others 1; counted in halves to stay in integers.
function projectNameLength(name) {
  return characters(name).reduce((halves, character) => halves + (fullWidth.test(character) ? 3 : 2), 0) / 2;
}

export function validateProjectName(name) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('项目名称不能为空');
  }
  const length = projectNameLength(name);
  if (length > 14) {
    throw new Error(`项目名称「${name}」计 ${length}，超过上限 14（中文、全角符号和 emoji 每个计 1.5，其他字符每个计 1）`);
  }
}

export function validateProjectSummary(summary) {
  if (typeof summary !== 'string' || !summary.trim()) {
    throw new Error('项目简介不能为空');
  }
  if (characters(summary).length > 70) {
    throw new Error('项目简介不得超过70个字符（包含中文、英文、空格和符号）');
  }
}

export function validateParticipantCount(value) {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error('participantCount 必须为非负安全整数');
  }
}

export function validateRecruitmentData(project) {
  for (const position of project.roles) {
    for (const field of ['filledCount', 'requiredCount']) {
      const value = position[field];
      if (value != null && (!Number.isSafeInteger(value) || value < 0)) {
        throw new Error(`${project.slug}: ${position.role}.${field} 必须为非负安全整数或留空`);
      }
    }
  }
}
