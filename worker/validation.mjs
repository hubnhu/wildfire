import { site, statusOptions, roleNames, applicationProjects } from '../src/lib/content.mjs';

export class ApplicationError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const text = (raw, maxLength, required = false) => {
  if (typeof raw !== 'string') throw new ApplicationError('请检查填写内容。');
  const value = raw.trim();
  if (required && !value) throw new ApplicationError('请填写所有必填项。');
  if (value.length > maxLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) throw new ApplicationError('请检查填写内容。');
  return value;
};

export const scalar = (form, name, maxLength, required = false) => {
  const values = form.getAll(name);
  if (values.length > 1) throw new ApplicationError('请检查填写内容。');
  return text(values[0] ?? '', maxLength, required);
};

// The applicant details the admin may correct later; the application form and the admin share these rules.
export function validateProfile(input) {
  const name = text(input.name, 100, true);
  const contact = text(input.contact, 200, true);
  const time = text(input.time, 200, true);
  if ([name, contact, time].some((value) => /[\r\n]/.test(value))) throw new ApplicationError('请检查填写内容。');
  const status = text(input.status, 20, true);
  if (!Object.hasOwn(statusOptions, status)) throw new ApplicationError('请选择你现在的状态。');
  return { name, contact, time, status };
}

// Extension → accepted MIME types (the first is the one sent on) and the entry an Office ZIP of that kind must hold.
const documentTypes = {
  pdf: { mime: ['application/pdf'] },
  doc: { mime: ['application/msword', 'application/vnd.ms-word'] },
  docx: { mime: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip'], entry: 'word/document.xml' },
  ppt: { mime: ['application/vnd.ms-powerpoint'] },
  pptx: { mime: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/zip'], entry: 'ppt/presentation.xml' },
};
export const fileExtension = (name) => name.split('.').pop().toLowerCase();
export const documentContentType = (name) => documentTypes[fileExtension(name)]?.mime[0];
export const unsafeFileName = (name) => name.length > 180 || /[\x00-\x1f\x7f/\\]/.test(name);

// Reads ZIP directory names without inflating attacker-controlled compressed data.
async function zipHolds(file, entry) {
  const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 65557)).arrayBuffer());
  const view = new DataView(tail.buffer);
  let eocd = -1;
  for (let index = tail.length - 22; index >= 0; index--) {
    if (view.getUint32(index, true) === 0x06054b50 && index + 22 + view.getUint16(index + 20, true) === tail.length) { eocd = index; break; }
  }
  if (eocd < 0 || view.getUint16(eocd + 4, true) !== 0 || view.getUint16(eocd + 6, true) !== 0) return false;
  const directorySize = view.getUint32(eocd + 12, true);
  const offset = view.getUint32(eocd + 16, true);
  if (directorySize > 256 * 1024 || offset + directorySize > file.size - 22) return false;
  const directory = new Uint8Array(await file.slice(offset, offset + directorySize).arrayBuffer());
  const directoryView = new DataView(directory.buffer);
  const names = new Set();
  let position = 0;
  while (position + 46 <= directory.length) {
    if (directoryView.getUint32(position, true) !== 0x02014b50) return false;
    const nameSize = directoryView.getUint16(position + 28, true);
    const extraSize = directoryView.getUint16(position + 30, true);
    const commentSize = directoryView.getUint16(position + 32, true);
    const next = position + 46 + nameSize + extraSize + commentSize;
    if (next > directory.length) return false;
    names.add(new TextDecoder().decode(directory.slice(position + 46, position + 46 + nameSize)));
    position = next;
  }
  return position === directory.length && names.has('[Content_Types].xml') && names.has(entry);
}

// 'type' when the name or declared type is not one of `extensions`, 'content' when the bytes are not that kind of
// file, null when it passes. This is a signature check, not a full parse or a virus scan.
export async function documentProblem(file, extensions) {
  const extension = fileExtension(file.name);
  const kind = extensions.includes(extension) ? documentTypes[extension] : null;
  if (!kind || (file.type && file.type !== 'application/octet-stream' && !kind.mime.includes(file.type))) return 'type';
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const starts = (signature) => signature.every((byte, index) => byte === head[index]);
  if (extension === 'pdf') return starts([0x25, 0x50, 0x44, 0x46, 0x2d]) ? null : 'content';
  if (!kind.entry) return starts([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) ? null : 'content';
  return starts([0x50, 0x4b, 0x03, 0x04]) && await zipHolds(file, kind.entry) ? null : 'content';
}

export async function validateResume(file, maxMb = site.resumeMaxMb) {
  if (!file || typeof file === 'string' || !file.name || file.size === 0) throw new ApplicationError('请选择简历文件。');
  if (file.size > maxMb * 1024 * 1024) throw new ApplicationError(`简历不能超过 ${maxMb}MB。`, 413);
  if (unsafeFileName(file.name)) throw new ApplicationError('请检查简历文件名。');
  const problem = await documentProblem(file, ['pdf', 'doc', 'docx']);
  if (problem === 'type') throw new ApplicationError('简历只支持 PDF、DOC 或 DOCX。');
  if (problem) throw new ApplicationError(fileExtension(file.name) === 'pdf' ? '请上传有效的 PDF 文件。' : '请上传有效的 Word 文件。');
}

export async function validateApplication(form) {
  const single = (name) => { const values = form.getAll(name); if (values.length > 1) throw new ApplicationError('请检查填写内容。'); return values[0] ?? ''; };
  const { name, contact, time, status } = validateProfile({ name: single('name'), contact: single('contact'), time: single('time'), status: single('status') });
  const project = scalar(form, 'project', 100) || 'any';
  const selectedProject = applicationProjects().find((item) => item.slug === project);
  if (project !== 'any' && !selectedProject) throw new ApplicationError('这个项目暂未开放申请，请重新选择。');
  const roles = form.getAll('role');
  if (roles.length > Object.keys(roleNames).length || roles.some((role) => typeof role !== 'string' || !Object.hasOwn(roleNames, role))) throw new ApplicationError('请选择有效的岗位。');
  if (scalar(form, 'tos', 10, true) !== 'yes') throw new ApplicationError('请阅读并同意参与须知。');
  const resumes = form.getAll('resume');
  if (resumes.length !== 1) throw new ApplicationError('请选择一个简历文件。');
  const resume = resumes[0];
  await validateResume(resume);
  return {
    name, contact, status, project, roleIds: [...new Set(roles)], statusLabel: statusOptions[status], projectName: selectedProject?.name ?? site.generalApplicationLabel,
    roles: [...new Set(roles)].map((role) => roleNames[role]), resume, time,
    work: scalar(form, 'work', 5000), why: scalar(form, 'why', 5000),
    termsVersion: scalar(form, 'termsVersion', 100, true),
  };
}
