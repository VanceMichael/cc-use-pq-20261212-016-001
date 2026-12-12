// 试验田交接场景：脚本目录(analysis)与不可信数据目录(analysis/data)分离。
// Node 无 Python 的 -I；本文件为 ESM、导入均为显式相对路径，且从仓库根目录运行、数据仅以路径参数传入，
// 因此不会从数据目录加载任何代码。
// 类比映射：
//   两块试验田        -> field 11(田A) / field 12(田B)，同一通道 channel 2
//   一台移动测点      -> 设备 serial 71，t=130 经已核实 handoff 从 11 -> 12
//   新型记录器        -> 来源 Modern（edition 2，先送达）
//   旧型记录器        -> 来源 Legacy（edition 1，晚到的补件，含交接前读数，页序号与 Modern 撞号）
//   归属未证实材料    -> 来源 Drifter（无法识别为日志）
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { writeJournal, FILE_LIMIT, BATCH_LIMIT } from "../dist/src/archive/journal.js";
import { collect, openSurvey, manifest } from "../dist/src/archive/intake.js";
import { Registry } from "../dist/src/survey/registry.js";
import { coverage } from "../dist/src/survey/coverage.js";
import { seal, replay } from "../dist/src/reports/receipt.js";
import { pages, affected } from "../dist/src/reports/recovery.js";
import { incidents } from "../dist/src/reports/workbench.js";
import { traceDevice } from "../dist/src/survey/ledger.js";
import { measuringRange } from "../dist/src/survey/concordance.js";
import { execute } from "../dist/src/main.js";

const DATA = join(import.meta.dirname, "data");
const r = (time, raw, serial = 71, version = 1, ordinal = 1) =>
  ({ kind: "reading", serial, time, raw, version, ordinal });

// 设备登记与唯一有效标定（v1，整段有效；raw 范围 [-100,100]，gain=3 zero=5）
const device = { kind: "device", serial: 71, field: 11, channel: 2, starts: 100, ends: 200 };
const calibration = { kind: "calibration", serial: 71, version: 1, starts: 100, gain: 3, zero: 5, low: -100, high: 100 };
const handoff = { kind: "handoff", serial: 71, time: 130, oldField: 11, newField: 12 };

// 新型记录器（先送达）：登记/标定/交接 + 各时段读数
const modernBytes = writeJournal(31, 2, [
  { sequence: 1, rows: [device, calibration, handoff] },
  { sequence: 2, rows: [r(105, 20), r(115, 22), r(125, 27), r(135, 30), r(145, 31)] },
]);

// 旧型记录器（晚送补件，edition 1）：页序号 1、2 与新型撞号；
// 交接前读数中 t105/t125 为一致副本，t115 为另一版本(raw=25 vs 新型 22)；另含一条交接后读数
const legacyBytes = writeJournal(47, 1, [
  { sequence: 1, rows: [r(105, 20), r(115, 25), r(125, 27)] },
  { sequence: 2, rows: [r(135, 30)] },
]);

// 归属未证实的材料：不是可识别日志
const drifterBytes = Buffer.from("PAPER-LOOSE-PAGE-NO-HEADER-0000");

const files = [
  { source: "Modern", bytes: modernBytes },
  { source: "Legacy", bytes: legacyBytes },
  { source: "Drifter", bytes: drifterBytes },
];
for (const f of files) writeFileSync(join(DATA, f.source), f.bytes);

// 两种送达次序的清单
const orderForward = [
  { source: "Modern", path: join(DATA, "Modern") },
  { source: "Legacy", path: join(DATA, "Legacy") },
  { source: "Drifter", path: join(DATA, "Drifter") },
];
const orderReversed = orderForward.toReversed();
writeFileSync(join(DATA, "manifest-a.json"), JSON.stringify(orderForward));
writeFileSync(join(DATA, "manifest-b.json"), JSON.stringify(orderReversed));

// 补件前的较早状态：只有新型记录器(+未证实材料)，旧型记录器尚未送达
const orderEarly = orderForward.filter((x) => x.source !== "Legacy");
writeFileSync(join(DATA, "manifest-early.json"), JSON.stringify(orderEarly));
const surveyEarly = collect([files[0], files[2]]);

const fieldA = { field: 11, channel: 2, from: 100, to: 130, step: 10, require: 1 }; // 田A
const fieldB = { field: 12, channel: 2, from: 130, to: 150, step: 10, require: 1 }; // 田B
const stable = (x) => JSON.stringify(x);

// 同一组字节按两种送达次序归集
const surveyForward = collect(files);
const surveyReversed = collect(files.toReversed());

// ---- 断言 1：归集结果与送达次序无关（报告、未确认页、实物区间）----
assert.equal(stable(surveyForward.reports), stable(surveyReversed.reports), "intake 报告随次序变化");
assert.equal(stable(surveyForward.records.map((x) => x.origin)),
  stable(surveyReversed.records.map((x) => x.origin)), "实物区间(origin)随次序变化");
assert.equal(surveyForward.bytes, surveyReversed.bytes);
assert.ok(surveyForward.bytes <= BATCH_LIMIT, "超过 16 MiB 批量上限");

// ---- 断言 2：经 CLI 完整路径(openSurvey)在两份清单上得到完全一致的全套报告 ----
const runAll = async (manifestPath) => {
  const { survey, locate } = await openSurvey(await manifest(manifestPath));
  const out = {};
  out.intake = pages(survey);
  const registry = new Registry(survey);
  out.membership129 = registry.membership(71, 129);
  out.membership130 = registry.membership(71, 130);
  out.operation = registry.chronology(71);
  out.trace = traceDevice(survey, 71, 100, 150, 50);
  out.incidents = incidents(survey, 100, 150, 20);
  out.coverageA = coverage(survey, fieldA);
  out.coverageB = coverage(survey, fieldB);
  out.rangeA = measuringRange(survey, 11, 2, 100, 130, 10);
  out.rangeB = measuringRange(survey, 12, 2, 130, 150, 10);
  out.impact = affected(survey, "Legacy", 100, 150);
  out.sealA = seal(survey, fieldA);
  out.sealB = seal(survey, fieldB);
  return { out, locate };
};
const a = await runAll(join(DATA, "manifest-a.json"));
const b = await runAll(join(DATA, "manifest-b.json"));
for (const key of Object.keys(a.out)) {
  assert.equal(stable(a.out[key]), stable(b.out[key]), `报告 ${key} 随送达次序变化`);
}

// ---- 较早报告：补件前封存田A；补件后用 replay 复核当时所用范围 ----
const earlySeal = seal(surveyEarly, fieldA);
assert.ok(earlySeal.sealed, "补件前田A本应可封存");
const earlyReceipt = earlySeal.receipt;
const locate = a.locate; // 指向当前(已补件)磁盘文件
const replayNow = await replay(surveyForward, earlyReceipt, locate);
// 补件引入分歧读数 -> 封存决定不再可复现，但收据仍能解析、当时范围仍可逐项重算
const earlyRange = {
  request: earlyReceipt.request,
  origins: earlyReceipt.origins.map((o) => `${o.source}#p${o.page}[${o.begin}-${o.end}]`),
  replayAfterSupplement: replayNow.ok ? null : { ok: false, reason: replayNow.reason, lost: replayNow.lost.length },
  stillRecheckable: replayNow.ok === false && replayNow.lost.length === 0, // 原件都在，只是结论变了
};

// ---- 经真实 CLI 入口(execute)在两份次序相反的清单上逐命令比对 ----
const cli = [
  ["intake"],
  ["coverage", "11", "2", "100", "130", "10", "1"],
  ["coverage", "12", "2", "130", "150", "10", "1"],
  ["trace", "71", "100", "150", "50"],
  ["operation", "71", "100", "150"],
  ["membership", "129", "10"],
  ["membership", "130", "10"],
  ["incidents", "100", "150", "20"],
  ["range", "11", "2", "100", "130", "10"],
  ["statistics", "20"],
  ["source-impact", "Legacy", "100", "150"],
];
const cliCheck = [];
for (const args of cli) {
  const x = await execute([args[0], join(DATA, "manifest-a.json"), ...args.slice(1)]);
  const y = await execute([args[0], join(DATA, "manifest-b.json"), ...args.slice(1)]);
  const same = stable(x) === stable(y);
  assert.ok(same, `CLI ${args[0]} 输出随送达次序变化`);
  cliCheck.push({ command: args[0], identical: same });
}

// ---- 输出供人工复核的关键结论 ----
const result = {
  bytes: {
    perFile: Object.fromEntries(files.map((f) => [f.source, f.bytes.length])),
    total: surveyForward.bytes,
    fileLimit: FILE_LIMIT,
    batchLimit: BATCH_LIMIT,
    withinLimits: files.every((f) => f.bytes.length <= FILE_LIMIT) && surveyForward.bytes <= BATCH_LIMIT,
  },
  intake: pages(surveyForward).map(({ physical: _p, hash: _h, ...rest }) => rest),
  handoff: {
    at129: a.out.membership129,
    at130: a.out.membership130,
  },
  fieldA11: summarize(a.out.coverageA),
  fieldB12: summarize(a.out.coverageB),
  trace: a.out.trace.details.map((d) => ({ time: d.time, ordinal: d.ordinal, sample: d.sample, failure: d.failure, sources: d.proof.map((p) => p.source) })),
  incidents: a.out.incidents.sample,
  calibrationRange: { fieldA: a.out.rangeA.cells, fieldB: a.out.rangeB.cells },
  impactOfLegacy: {
    before: a.out.impact.before, after: a.out.impact.after,
    lost: a.out.impact.lost, restored: a.out.impact.restored,
  },
  seal: {
    fieldA: { sealed: a.out.sealA.sealed, reason: a.out.sealA.reason ?? null },
    fieldB: { sealed: a.out.sealB.sealed, stamp: a.out.sealB.sealed ? a.out.sealB.receipt.stamp : null },
  },
  earlyReport: earlyRange,
  orderIndependence: { identicalReports: true, cli: cliCheck, manifests: ["manifest-a.json", "manifest-b.json"] },
};
writeFileSync(join(DATA, "result.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));

function summarize(report) {
  return {
    complete: report.complete,
    sourceProblems: report.sourceProblems,
    periods: report.periods.map((p) => ({
      start: p.start, end: p.end, accepted: p.accepted, rejected: p.rejected,
      status: p.status, total: p.total, sources: [...new Set(p.proof.map((x) => x.source))].sort(),
    })),
  };
}
