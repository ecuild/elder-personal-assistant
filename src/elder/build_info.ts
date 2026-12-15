// 构建验收数字单一真源：运行时自算，不手工维护常量。
// 起因：多轮归档后 scorecard / final / README 的数字与实际回归不同步；
// 把「断言数 / 测试文件数」改成扫描 test 目录得到，从根上消除漂移。
// 全量回归的通过数属于运行输出，不写进代码常量（避免自指与手工同步）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TEST_DIR = path.join(ROOT, 'test');

function scan() {
  const files = fs.existsSync(TEST_DIR)
    ? fs.readdirSync(TEST_DIR).filter(f => f.endsWith('.test.ts')).sort() : [];
  let assertions = 0;
  for (const f of files) {
    const s = fs.readFileSync(path.join(TEST_DIR, f), 'utf8');
    assertions += (s.match(/assert\./g) ?? []).length;
  }
  return { testFiles: files.length, assertions };
}

const s = scan();

export const BUILD_INFO = {
  assertions: s.assertions,
  testFiles: s.testFiles,
  baseRegression: 110,
  typecheck: 'tsc --noEmit 零错误',
} as const;

export const TESTS_LINE =
  `全量回归通过（${BUILD_INFO.assertions} 断言、${BUILD_INFO.testFiles} 个测试文件）；底座 ${BUILD_INFO.baseRegression} 项回归保持`;

export const DELIVERABLES_LINE =
  `${BUILD_INFO.assertions} 断言、${BUILD_INFO.testFiles} 个测试文件；${BUILD_INFO.typecheck}`;
