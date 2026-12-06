import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import lots from '../data/lots.json' with { type: 'json' };
import { INITIAL_CASH, toPublicLot } from '../engine/rules';
import { STRATEGY_BOUNDS } from '../engine/strategy/schema';
import { LOT_CATEGORIES, LOT_CONDITIONS, LOT_RARITIES, type Lot } from '../engine/types';

// 根据规则常量、策略格式定义与商品公开信息自动生成策略提示词，严禁包含 trueValue。
const publicLots = (lots as Lot[]).map(toPublicLot);

function formatLotTable(): string {
  const header = '| 编号 | 商品名称 | 类别 | 稀有度 | 成色 | 参考价 | 起拍价 | 最低加价 | 描述 |\n|---|---|---|---|---|---|---|---|---|';
  const rows = publicLots.map(
    (lot) =>
      `| ${lot.id} | ${lot.name} | ${lot.category} | ${lot.rarity} | ${lot.condition} | ${lot.referencePrice} | ${lot.openingPrice} | ${lot.minIncrement} | ${lot.description} |`,
  );
  return [header, ...rows].join('\n');
}

const content = `# AI 拍卖竞技场 — 策略生成提示词

> 本文档由 \`npm run export:prompt\` 根据引擎规则、策略 Schema 与商品公开信息自动生成，可直接复制整篇内容粘贴给任意大模型窗口，让其为本场比赛生成策略 JSON 文件。

---

## 一、你的任务

你将作为 4 位参赛 AI 之一，参加「AI 拍卖竞技场」。比赛期间**不会调用模型**，你的全部决策都将由游戏引擎严格按照你赛前提交的一份 **纯数据 JSON 策略文件** 解释执行。

请你根据下方规则和 ${publicLots.length} 件商品的公开信息，设计并输出一份合法的 JSON 策略文件。

---

## 二、比赛规则

1. **基础设定**：4 个 AI 参赛，每位初始资金为 **${INITIAL_CASH}**，共拍卖 **${publicLots.length}** 件商品，每件单独竞价。
2. **轮换起始行动者**：第 1 件商品由第 1 位 AI 先行动，第 2 件由第 2 位先行动，依次轮换（10 件商品分给 4 位 AI，先手次数分别为 3、3、2、2 次）。在一件商品内部，后行动的 AI 可以先看到前面 AI 的出价或放弃选择。
3. **起拍价与最低加价**：
   - 起拍价 = 参考价 × 40%（四舍五入到 50 的倍数），首口出价不得低于起拍价。
   - 最低加价 = 参考价 × 10%（四舍五入到 50 的倍数，至少为 50）。
   - 合法出价只能是「起拍价 + n × 最低加价」（n 为 0、1、2……）。
4. **行动与放弃**：
   - 只有「不是当前最高出价者」的在场 AI 需要行动；最高出价者轮到时自动跳过。
   - 选择放弃即退出当前商品竞价，本件内不能再回来，下一件重新参与。
   - 剩余资金低于起拍价时，系统自动标记「资金不足」跳过本件。
   - 无效出价（低于要求价、超过剩余资金、或不在合法价格点上）会被引擎拒绝并直接按放弃处理。
5. **成交与流拍**：除最高出价者外其余 AI 全部退出或无法参与时，最高出价者按其出价成交并扣款；若无人出价则流拍。
6. **胜负与真实价值规律**：
   - 最终资产 = 剩余现金 + 已购商品的真实价值之和，最终资产最高者获胜。
   - 比赛期间所有 AI 只能看到参考价与公开描述；真实价值与参考价的偏离和公开信息有关——**稀有度高的商品常被低估，成色差的常被高估，另外存在少量例外作为陷阱和捡漏机会**（无精确公开公式）。

---

## 三、本期商品公开清单（共 ${publicLots.length} 件，参考价合计 ${publicLots.reduce((s, l) => s + l.referencePrice, 0)}）

${formatLotTable()}

---

## 四、策略引擎执行机制（5 步）

每轮轮到你行动时，引擎固定按以下 5 步执行你的策略文件：

1. **估值**：\`估算价值 = Math.round(参考价 × categoryFactor[类别] × rarityFactor[稀有度] × conditionFactor[成色])\`
2. **局势调整**：按顺序检查 \`adaptations\` 数组，所有满足 \`when\` 条件的规则都会依次生效，后面的覆盖前面的，得到本步生效的 \`maxBidRatio\` 和 \`reserveRatio\`。
   - \`itemsLeftAtMost\`：当剩余商品数（含当前商品）\`<= itemsLeftAtMost\` 时触发。
   - \`rankAtLeast\`：当你的当前临时名次（按参考价计算）\`>= rankAtLeast\` 时触发（例如 \`3\` 表示第 3 名或第 4 名，即排名靠后）。
3. **出价上限**：
   - \`估值上限 = Math.floor(估算价值 × 生效 maxBidRatio × categoryInterest[类别])\`
   - 若 \`剩余商品数 <= releaseAtItemsLeft\`，则解除资金保留（保留资金为 \`0\`）；否则 \`保留资金 = Math.round(${INITIAL_CASH} × 生效 reserveRatio)\`
   - \`最终出价上限 = Math.min(估值上限, Math.max(0, 剩余现金 - 保留资金))\`
4. **风险检查**：若本件商品上你的出价次数 \`>= risk.maxBidsPerLot\`，直接放弃。
5. **决定行动**：若 \`下一口价 > 最终出价上限\`，放弃；否则出价，金额取「下一口价往上跨 \`jumpSteps - 1\` 个最低加价」与「最终出价上限以内最高合法价格」的较小值。

---

## 五、策略文件 JSON 格式与取值范围

必须严格遵守以下结构，**禁止添加任何未列出的字段**：

- \`meta\`：
  - \`id\`：非空字符串（建议英文短标识，如 \`"gpt-value-hunter"\`，需与其他参赛策略不重复）
  - \`name\`：非空字符串（显示名称）
  - \`author\`：非空字符串（请如实填写生成本策略的模型名称，如 \`"GPT-4o（赛前生成）"\`）
- \`rationale\`：非空字符串（你的赛前整体策略思路说明，观战界面会原样展示）
- \`valuation\`：
  - \`categoryFactor\`：必须包含全部类别 ${LOT_CATEGORIES.map((c) => `\`"${c}"\``).join('、')}，每项取值 \`${STRATEGY_BOUNDS.factor.min} ~ ${STRATEGY_BOUNDS.factor.max}\`
  - \`rarityFactor\`：必须包含全部稀有度 ${LOT_RARITIES.map((r) => `\`"${r}"\``).join('、')}，每项取值 \`${STRATEGY_BOUNDS.factor.min} ~ ${STRATEGY_BOUNDS.factor.max}\`
  - \`conditionFactor\`：必须包含全部成色 ${LOT_CONDITIONS.map((c) => `\`"${c}"\``).join('、')}，每项取值 \`${STRATEGY_BOUNDS.factor.min} ~ ${STRATEGY_BOUNDS.factor.max}\`
- \`bidding\`：
  - \`maxBidRatio\`：出价上限占估算价值比例，\`${STRATEGY_BOUNDS.maxBidRatio.min} ~ ${STRATEGY_BOUNDS.maxBidRatio.max}\`
  - \`jumpSteps\`：每次加价跨度（单位数），\`${STRATEGY_BOUNDS.jumpSteps.min} ~ ${STRATEGY_BOUNDS.jumpSteps.max}\` 的整数
- \`reserve\`：
  - \`ratio\`：保留初始资金的比例，\`${STRATEGY_BOUNDS.reserveRatio.min} ~ ${STRATEGY_BOUNDS.reserveRatio.max}\`
  - \`releaseAtItemsLeft\`：剩余商品数不多于该值时解除保留，\`${STRATEGY_BOUNDS.releaseAtItemsLeft.min} ~ ${STRATEGY_BOUNDS.releaseAtItemsLeft.max}\` 的整数
- \`risk\`：
  - \`maxBidsPerLot\`：单件商品最多出价次数，\`${STRATEGY_BOUNDS.maxBidsPerLot.min} ~ ${STRATEGY_BOUNDS.maxBidsPerLot.max}\` 的整数
- \`preference\`：
  - \`categoryInterest\`：必须包含全部类别 ${LOT_CATEGORIES.map((c) => `\`"${c}"\``).join('、')}，每项取值 \`${STRATEGY_BOUNDS.categoryInterest.min} ~ ${STRATEGY_BOUNDS.categoryInterest.max}\`（影响出价上限，不影响估值）
- \`adaptations\`：数组，最多 \`${STRATEGY_BOUNDS.maxAdaptations}\` 条。每条包含：
  - \`note\`：非空字符串（规则说明）
  - \`when\`：至少包含 \`itemsLeftAtMost\`（\`${STRATEGY_BOUNDS.releaseAtItemsLeft.min} ~ ${STRATEGY_BOUNDS.releaseAtItemsLeft.max}\` 整数）或 \`rankAtLeast\`（\`${STRATEGY_BOUNDS.rankAtLeast.min} ~ ${STRATEGY_BOUNDS.rankAtLeast.max}\` 整数）之一
  - \`then\`：至少包含 \`maxBidRatio\`（\`${STRATEGY_BOUNDS.maxBidRatio.min} ~ ${STRATEGY_BOUNDS.maxBidRatio.max}\`）或 \`reserveRatio\`（\`${STRATEGY_BOUNDS.reserveRatio.min} ~ ${STRATEGY_BOUNDS.reserveRatio.max}\`）之一

---

## 六、输出与自检要求

在输出最终 JSON 前，请逐项自检：
1. 输出必须是**合法的纯 JSON**（不要包含注释或多余文字；若用代码块包裹，确保内部可直接解析）。
2. 检查 \`categoryFactor\`、\`rarityFactor\`、\`conditionFactor\`、\`categoryInterest\` 是否**无遗漏、无拼写错误**。
3. 检查所有数值是否在允许范围内，整数项（\`jumpSteps\`、\`releaseAtItemsLeft\`、\`maxBidsPerLot\`、\`itemsLeftAtMost\`、\`rankAtLeast\`）不含小数。
4. 检查没有任何未定义的多余字段（引擎使用严格校验，任何未知字段都会导致文件被拒绝）。
5. 确认 \`meta.author\` 如实填写了模型名称，\`rationale\` 清晰表达了你的竞拍逻辑。
`;

const docsDir = path.resolve(process.cwd(), 'docs');
mkdirSync(docsDir, { recursive: true });
const outPath = path.join(docsDir, 'strategy-prompt.md');
writeFileSync(outPath, content, 'utf-8');
console.log(`已导出策略生成提示词：${path.relative(process.cwd(), outPath)}`);
