import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseStrategyJson } from '../engine/strategy/schema';

function collectTargets(args: string[]): string[] {
  if (args.length > 0) {
    return args.map((item) => path.resolve(process.cwd(), item));
  }
  const dir = path.resolve(process.cwd(), 'strategies');
  return readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => path.join(dir, name));
}

const targets = collectTargets(process.argv.slice(2));
if (targets.length === 0) {
  console.error('未找到任何策略文件（.json）');
  process.exit(1);
}

let hasError = false;
const seenIds = new Map<string, string>();

for (const filePath of targets) {
  const rel = path.relative(process.cwd(), filePath);
  let raw: string;
  try {
    if (!statSync(filePath).isFile()) {
      console.error(`✗ ${rel}：不是文件`);
      hasError = true;
      continue;
    }
    raw = readFileSync(filePath, 'utf-8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`✗ ${rel}：读取失败（${message}）`);
    hasError = true;
    continue;
  }

  const result = parseStrategyJson(raw);
  if (!result.ok) {
    console.error(`✗ ${rel} 校验失败：`);
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    hasError = true;
    continue;
  }

  const existing = seenIds.get(result.strategy.meta.id);
  if (existing) {
    console.error(`✗ ${rel}：meta.id「${result.strategy.meta.id}」与 ${existing} 重复`);
    hasError = true;
    continue;
  }
  seenIds.set(result.strategy.meta.id, rel);
  console.log(`✓ ${rel}（${result.strategy.meta.id} / ${result.strategy.meta.name}）校验通过`);
}

if (hasError) {
  process.exit(1);
}
