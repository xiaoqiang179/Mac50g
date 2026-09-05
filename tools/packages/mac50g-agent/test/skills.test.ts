import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  isSkillName,
  listSkills,
  loadSkill,
  resolveSkillsDir,
} from "../src/skills.js";

const VALID = `---
name: hp50g-ch03-real-numbers
description: "实数输入方式、RPN/ALG 中的四则与乘幂。"
whenToUse: "模型做普通数值四则、函数求值，或需要控制显示格式/精度时"
---
# 实数计算
正文内容……按键示例。
`;

async function makeSkillsDir(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "mac50g-skills-"));
  for (const [name, content] of Object.entries(files)) {
    await writeFile(join(dir, name), content, "utf8");
  }
  return dir;
}

test("isSkillName 只接受小写 kebab-case", () => {
  assert.equal(isSkillName("hp50g-ch03-real-numbers"), true);
  assert.equal(isSkillName("bad name"), false);
  assert.equal(isSkillName("BadName"), false);
  assert.equal(isSkillName("hp50g-ch03_real"), false);
});

test("listSkills 只返回合法技能并按名称排序", async () => {
  const dir = await makeSkillsDir({
    "zz-invalid.md": `---
name: Bad_Name
description: "x"
---
正文`,
    "aa-invalid.md": `没有 frontmatter 的文件`,
    "no-desc.md": `---
name: hp50g-no-desc
---
正文`,
    "02-b.md": `---
name: hp50g-ch02-introducing-calculator
description: "第二章"
---
乙`,
    "01-a.md": `---
name: hp50g-ch01-getting-started
description: "第一章"
---
甲`,
  });
  try {
    const skills = await listSkills(dir);
    assert.deepEqual(
      skills.map((s) => s.name),
      ["hp50g-ch01-getting-started", "hp50g-ch02-introducing-calculator"],
    );
    assert.ok(skills[0].whenToUse === undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("listSkills 目录不存在时返回空数组", async () => {
  const skills = await listSkills(join(tmpdir(), "does-not-exist-xyz"));
  assert.deepEqual(skills, []);
});

test("loadSkill 读取正文，缺失/非法名称返回 undefined", async () => {
  const dir = await makeSkillsDir({ "hp50g-ch03-real-numbers.md": VALID });
  try {
    const skill = await loadSkill(dir, "hp50g-ch03-real-numbers");
    assert.ok(skill);
    assert.equal(skill.name, "hp50g-ch03-real-numbers");
    assert.equal(skill.description, "实数输入方式、RPN/ALG 中的四则与乘幂。");
    assert.match(skill.content, /# 实数计算/);

    assert.equal(await loadSkill(dir, "missing-skill"), undefined);
    assert.equal(await loadSkill(dir, "Bad_Name"), undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("resolveSkillsDir 优先使用 MAC50G_SKILLS_DIR", async () => {
  const target = join(tmpdir(), "my-skills");
  const prev = process.env.MAC50G_SKILLS_DIR;
  try {
    process.env.MAC50G_SKILLS_DIR = target;
    assert.equal(resolveSkillsDir(), target);
  } finally {
    if (prev === undefined) delete process.env.MAC50G_SKILLS_DIR;
    else process.env.MAC50G_SKILLS_DIR = prev;
  }
});
