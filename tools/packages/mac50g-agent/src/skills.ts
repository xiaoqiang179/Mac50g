// HP 50g 章节技能：从 `tools/ai-assistant/skills/*.md` 读取按章节组织的知识。
// 模型通过 `list_hp50g_skills` / `load_hp50g_skill` 按需加载，避免把所有章节一次性
// 塞进上下文。技能文件与 DSH 技能同构（YAML frontmatter name/description/whenToUse + 正文），
// 这样同一批文件既能被 mac50g 内置 agent 消费，也能被任意 DSH 会话用 skill 工具加载。
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface SkillSummary {
  name: string;
  description: string;
  whenToUse?: string;
  /** 源文件名，便于定位。 */
  source: string;
}

export interface SkillDetail extends SkillSummary {
  /** 技能正文（frontmatter 之后的内容）。 */
  content: string;
}

const SKILL_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isSkillName(name: string): boolean {
  return SKILL_NAME.test(name);
}

interface Frontmatter {
  name?: string;
  description?: string;
  whenToUse?: string;
}

/** 解析 DSH 风格 frontmatter（首行 `---`，遇下一个 `---` 结束），返回 frontmatter 与正文。 */
function parseFrontmatter(text: string): { fm: Frontmatter; body: string } | undefined {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return undefined;
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === "---") {
      close = i;
      break;
    }
  }
  if (close < 0) return undefined;
  const fm: Frontmatter = {};
  for (const line of lines.slice(1, close)) {
    const m = /^([a-zA-Z-]+):[ \t]*(.*)$/.exec(line.trim());
    if (!m) continue;
    const key = m[1];
    let value = m[2];
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    if (key === "name") fm.name = value;
    else if (key === "description") fm.description = value;
    else if (key === "whenToUse") fm.whenToUse = value;
  }
  return { fm, body: lines.slice(close + 1).join("\n").trim() };
}

/**
 * 定位技能目录：优先 `MAC50G_SKILLS_DIR`；否则从 cwd 向上找含 `.git` 的仓库根，
 * 取其 `tools/ai-assistant/skills`；找不到则回退到相对本模块的仓库根路径（打包/回退场景）。
 */
export function resolveSkillsDir(): string {
  const env = process.env.MAC50G_SKILLS_DIR;
  if (env && env.trim()) return resolve(env);
  let current = process.cwd();
  while (true) {
    if (existsSync(join(current, ".git"))) {
      const skills = join(current, "tools", "ai-assistant", "skills");
      if (existsSync(skills)) return skills;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  // 编译产物位于 <repo>/tools/packages/mac50g-agent/dist/src/skills.js，
  // 向上 4 层回到 tools 工作区。
  return join(moduleDir, "../../../../ai-assistant/skills");
}

/** 列出目录下所有合法技能（按名称排序）。目录不存在或为空时返回 []。 */
export async function listSkills(skillsDir: string): Promise<SkillSummary[]> {
  let entries: string[];
  try {
    entries = await readdir(skillsDir);
  } catch {
    return [];
  }
  const out: SkillSummary[] = [];
  for (const entry of entries) {
    if (!entry.endsWith(".md")) continue;
    let text: string;
    try {
      text = await readFile(join(skillsDir, entry), "utf8");
    } catch {
      continue;
    }
    const parsed = parseFrontmatter(text);
    if (!parsed || !parsed.fm.name || !parsed.fm.description) continue;
    if (!isSkillName(parsed.fm.name)) continue;
    out.push({
      name: parsed.fm.name,
      description: parsed.fm.description,
      ...(parsed.fm.whenToUse ? { whenToUse: parsed.fm.whenToUse } : {}),
      source: basename(entry),
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** 读取指定名称技能的完整正文。找不到、名字非法或不匹配时返回 undefined。 */
export async function loadSkill(
  skillsDir: string,
  name: string,
): Promise<SkillDetail | undefined> {
  if (!isSkillName(name)) return undefined;
  let text: string;
  try {
    text = await readFile(join(skillsDir, `${name}.md`), "utf8");
  } catch {
    return undefined;
  }
  const parsed = parseFrontmatter(text);
  if (!parsed || !parsed.fm.name || parsed.fm.name !== name) return undefined;
  if (!parsed.fm.description) return undefined;
  return {
    name,
    description: parsed.fm.description,
    ...(parsed.fm.whenToUse ? { whenToUse: parsed.fm.whenToUse } : {}),
    content: parsed.body,
    source: basename(`${name}.md`),
  };
}
