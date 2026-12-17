import { describe, expect, it } from "vitest";
import { DEFAULT_CONFIG, SurvivalGame, findAutoGroups } from "@type-burst/game-core";
import type { Attribute, Block, BlockKind, GameEvent, PlayerCore } from "@type-burst/game-core";
import { GARBAGE_PHRASES, PHRASES } from "@type-burst/phrase-content";
import { TypingAutomaton } from "@type-burst/typing-engine";

function newGame(seed = "test-seed"): SurvivalGame {
  return new SurvivalGame(seed, PHRASES, GARBAGE_PHRASES);
}

function startPlaying(game: SurvivalGame): GameEvent[] {
  return game.advance(3000);
}

function coreBlocks(game: SurvivalGame): Block[] {
  return (game.getCore() as unknown as { blocks: Block[] }).blocks;
}

function setBoard(game: SurvivalGame, blocks: Block[]): void {
  const core = game.getCore() as unknown as {
    blocks: Block[];
    automatons: Map<number, unknown>;
    candidateIds: Set<number> | null;
    lockedId: number | null;
  };
  core.blocks = blocks;
  core.automatons = new Map();
  core.candidateIds = null;
  core.lockedId = null;
}

function setGauge(core: PlayerCore, value: number): void {
  (core as unknown as { gauge: number }).gauge = value;
}

let idCounter = 1000;
function block(
  row: number,
  col: number,
  attribute: Attribute | null,
  phraseIndex: number,
  kind: BlockKind = attribute === null ? "garbage" : "normal",
): Block {
  idCounter += 1;
  const phrase = PHRASES[phraseIndex]!;
  return {
    id: idCounter,
    kind,
    attribute,
    phraseId: phrase.id,
    displayText: phrase.displayText,
    readingKana: phrase.readingKana,
    row,
    col,
  };
}

/** 読みを直接指定したブロック */
function word(row: number, col: number, attribute: Attribute, readingKana: string): Block {
  return { ...block(row, col, attribute, 0), displayText: readingKana, readingKana };
}

function typePhrase(game: SurvivalGame, readingKana: string): GameEvent[] {
  const romaji = new TypingAutomaton(readingKana).getCanonicalRomaji();
  const events: GameEvent[] = [];
  for (const key of romaji) {
    events.push(...game.feedKey(key));
  }
  return events;
}

describe("初期盤面", () => {
  it("6列×6行で生成され、4連結グループが存在しない", () => {
    for (const seed of ["a", "b", "c", "duel-42"]) {
      const game = new SurvivalGame(seed, PHRASES, GARBAGE_PHRASES);
      expect(game.getSnapshot().player.blocks).toHaveLength(36);
      expect(findAutoGroups(coreBlocks(game), 4, 6, 12)).toHaveLength(0);
    }
  });

  it("同じSeedなら同じ盤面、異なるSeedなら異なる盤面", () => {
    const a1 = JSON.stringify(newGame("same").getSnapshot().player.blocks);
    const a2 = JSON.stringify(newGame("same").getSnapshot().player.blocks);
    const b = JSON.stringify(newGame("other").getSnapshot().player.blocks);
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
  });

  it("満杯スコアアタックは60ブロックとボム・プリズム各1個で開始する", () => {
    const game = new SurvivalGame(
      "daily-full-board",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { timeLimitMs: 120_000, fullBoardScoreAttack: true },
    );
    const player = game.getSnapshot().player;
    expect(player.blocks).toHaveLength(DEFAULT_CONFIG.columns * DEFAULT_CONFIG.visibleRows);
    expect(player.blocks.filter((item) => item.kind === "bomb")).toHaveLength(1);
    expect(player.blocks.filter((item) => item.kind === "prism")).toHaveLength(1);
    expect(player.danger).toBe(false);
    expect(findAutoGroups(coreBlocks(game), 4, 6, 12)).toHaveLength(0);
  });
});

describe("終了条件", () => {
  it("制限時間つきモードは指定時間で終了する", () => {
    const game = new SurvivalGame(
      "daily-time-limit",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { timeLimitMs: 5000 },
    );
    startPlaying(game);
    game.getCore().pauseRise = true;

    const events = game.advance(7000);
    const finished = events.find((event) => event.type === "survivalFinished");

    expect(game.getSnapshot().phase).toBe("ended");
    expect(game.getSnapshot().elapsedMs).toBe(5000);
    expect(game.getSnapshot().timeLimitMs).toBe(5000);
    expect(finished?.type).toBe("survivalFinished");
    if (finished?.type === "survivalFinished") {
      expect(finished.summary.finishReason).toBe("timeLimit");
      expect(finished.summary.survivedMs).toBe(5000);
      expect(finished.summary.timeLimitMs).toBe(5000);
    }
  });

  it("満杯スコアアタックは行上昇でトップアウトせず制限時間まで続く", () => {
    const game = new SurvivalGame(
      "daily-no-rise",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { timeLimitMs: 120_000, fullBoardScoreAttack: true },
    );
    startPlaying(game);

    expect(game.advance(119_999).some((event) => event.type === "toppedOut")).toBe(false);
    expect(game.getSnapshot().phase).toBe("playing");
    expect(game.getSnapshot().player.blocks).toHaveLength(
      DEFAULT_CONFIG.columns * DEFAULT_CONFIG.visibleRows,
    );

    const events = game.advance(1);
    expect(events.some((event) => event.type === "toppedOut")).toBe(false);
    expect(game.getSnapshot().phase).toBe("ended");
    expect(game.getSummary().finishReason).toBe("timeLimit");
  });

  it("時間では終了しない(トップアウトのみ)", () => {
    const game = newGame();
    startPlaying(game);
    const events: GameEvent[] = [];
    for (let i = 0; i < 1200 && game.getSnapshot().phase !== "ended"; i++) {
      events.push(...game.advance(100));
    }
    // 放置していればいずれ盤面があふれて終わる
    expect(game.getSnapshot().phase).toBe("ended");
    expect(events.some((e) => e.type === "toppedOut")).toBe(true);
    const finished = events.find((e) => e.type === "survivalFinished");
    expect(finished).toBeDefined();
    if (finished?.type === "survivalFinished") {
      // 30秒固定ではない: 行上昇の積み重ねで決まる
      expect(finished.summary.survivedMs).toBeGreaterThan(15000);
    }
  });

  it("行上昇は経過時間とともに加速する", () => {
    const game = newGame();
    startPlaying(game);
    const core = game.getCore();
    const early = core.currentRiseInterval();
    game.advance(60000); // 60秒経過(途中で終了していても interval 計算は進む)
    const late = core.currentRiseInterval();
    expect(late).toBeLessThan(early);
  });

  it("速さは最初から最後まで、1分ごとに同じ割合で上がる(D-149)", () => {
    const game = newGame("constant-ratio-rise");
    startPlaying(game);
    const core = game.getCore();
    core.pauseRise = true;
    const intervals = [core.currentRiseInterval()];
    for (let minute = 0; minute < 8; minute++) {
      game.advance(60_000);
      intervals.push(core.currentRiseInterval());
    }
    for (let i = 1; i < intervals.length; i++) {
      // 終盤だけ跳ね上がらない(旧設定では6分目に約2倍まで膨らんでいた)
      expect(intervals[i - 1]! / intervals[i]!).toBeCloseTo(DEFAULT_CONFIG.survivalRise.speedPerMinute, 6);
    }
  });

  it("消去や連鎖の最中でも、段は規則正しい間隔で落ちる(D-150)", () => {
    const game = newGame("steady-beat");
    startPlaying(game);
    const drops: number[] = [];
    for (let t = 0; t < 60_000 && game.getSnapshot().phase === "playing"; t += 10) {
      const blocks = game.getSnapshot().player.blocks;
      if (t % 350 === 0 && blocks.length > 6) {
        const next = blocks.find((b) => b.state === "idle" && b.kind === "normal");
        const reading = PHRASES.find((p) => p.displayText === next?.displayText)?.readingKana;
        if (reading) typePhrase(game, reading);
      }
      for (const e of game.advance(10)) {
        // 全消しのあとだけは、打つものがないので次の段をすぐ出す
        if (e.type === "allClear") drops.length = 0;
        if (e.type === "rowDropped") drops.push(t);
      }
    }
    const gaps = drops.slice(1).map((t, i) => t - drops[i]!);
    expect(gaps.length).toBeGreaterThan(8);
    for (let i = 1; i < gaps.length; i++) {
      // 速さは盤面に合わせて変わるが、1段ごとの変化はわずか。急に飛ばない
      expect(gaps[i]!).toBeLessThan(gaps[i - 1]! * 1.2);
      expect(gaps[i]!).toBeGreaterThan(gaps[i - 1]! * 0.8);
    }
  });

  it("盤面がすいている間は速くなり、積もってきたら元の速さへ戻る(D-150)", () => {
    const { speedPerMinute, startIntervalMs, lead } = DEFAULT_CONFIG.survivalRise;
    const game = newGame("rise-lead");
    startPlaying(game);
    const core = game.getCore();
    const base = (ms: number) => startIntervalMs / speedPerMinute ** (ms / 60_000);
    const crowded = coreBlocks(game).slice();
    expect(crowded.length).toBeGreaterThan(lead.crowdedBlocks);

    setBoard(game, [word(0, 0, "fire", "ねこ")]);
    game.advance(1_000);
    expect(core.currentRiseInterval()).toBeCloseTo(base(1_000 + lead.gain * 1_000), 3);

    setBoard(game, crowded);
    game.advance(3_000);
    expect(core.currentRiseInterval()).toBeCloseTo(base(4_000), 3);
  });
});

describe("消去の途中の入力(D-149)", () => {
  function step(game: SurvivalGame, ms: number): GameEvent[] {
    const events: GameEvent[] = [];
    for (let t = 0; t < ms; t += 10) events.push(...game.advance(10));
    return events;
  }

  it("消えている間に打った言葉も受け付け、続けて弾ける", () => {
    const game = newGame("type-ahead");
    startPlaying(game);
    game.getCore().pauseRise = true;
    const first = word(0, 0, "fire", "ねこ");
    const second = word(0, 3, "water", "みかん");
    setBoard(game, [first, second, word(0, 5, "wind", "さくら")]);

    typePhrase(game, "ねこ");
    const typed = typePhrase(game, "みかん");
    expect(typed.some((e) => e.type === "keyRejected")).toBe(false);
    expect(typed.find((e) => e.type === "phraseCompleted")).toMatchObject({ blockId: second.id, perfect: true, streak: 2 });
    expect(game.getSnapshot().player.blocks.find((b) => b.id === second.id)?.state).toBe("charged");

    const cleared = step(game, 1_000).flatMap((e) => (e.type === "blocksCleared" ? e.blocks.map((b) => b.id) : []));
    expect(cleared).toEqual([first.id, second.id]);
    expect(game.getSummary().incorrectKeyCount).toBe(0);
  });

  it("消え始めたブロックは、消去の途中では狙えない", () => {
    const game = newGame("no-retarget");
    startPlaying(game);
    game.getCore().pauseRise = true;
    setBoard(game, [word(0, 0, "fire", "ねこ"), word(0, 5, "wind", "さくら")]);
    typePhrase(game, "ねこ");
    expect(game.feedKey("n").some((e) => e.type === "keyRejected")).toBe(true);
  });

  it("打っている言葉が連鎖で消えても、残りの打鍵はミスにならない", () => {
    const game = newGame("ghost-input");
    startPlaying(game);
    game.getCore().pauseRise = true;
    // 左端の1個を消すと、上の水が落ちて4個つながり、打っている途中の「さくら」ごと消える
    const trigger = word(0, 0, "fire", "ねこ");
    const typing = word(0, 1, "water", "さくら");
    setBoard(game, [
      trigger,
      word(1, 0, "water", "みかん"),
      typing,
      word(0, 2, "water", "とけい"),
      word(0, 3, "water", "でんわ"),
      word(0, 5, "wind", "ふゆ"),
    ]);
    typePhrase(game, "ねこ");
    for (const key of "saku") game.feedKey(key);
    let vanished = false;
    for (let t = 0; t < 1_000 && !vanished; t += 10) {
      vanished = game.advance(10).some((e) => e.type === "blocksCleared" && e.blocks.some((b) => b.id === typing.id));
    }
    expect(vanished).toBe(true);
    const rest = [...game.feedKey("r"), ...game.feedKey("a")];
    expect(rest.filter((e) => e.type === "keyAccepted")).toHaveLength(2);
    expect(game.getSummary().incorrectKeyCount).toBe(0);
    expect(game.getSnapshot().player.lockedBlockId).toBeNull();
  });

  it("消えた言葉の残りと同じ文字で始まる別の言葉も、そのまま打てる", () => {
    const game = newGame("ghost-handover");
    startPlaying(game);
    const core = game.getCore() as unknown as { ghost: unknown; pauseRise: boolean };
    core.pauseRise = true;
    const next = word(0, 5, "wind", "りす");
    setBoard(game, [next]);
    const automaton = new TypingAutomaton("さくら");
    for (const key of "saku") automaton.feed(key);
    core.ghost = { automaton, keys: "", msLeft: 400 };
    const events = typePhrase(game, "りす");
    expect(events.some((e) => e.type === "keyRejected")).toBe(false);
    expect(events.find((e) => e.type === "phraseCompleted")).toMatchObject({ blockId: next.id, perfect: true });
  });

  it("消えている間に押した TYPE BURST は、消去のあとに発動する", () => {
    const game = newGame("queued-burst");
    startPlaying(game);
    game.getCore().pauseRise = true;
    setBoard(game, [word(0, 0, "fire", "ねこ"), word(0, 3, "water", "みかん"), word(0, 5, "wind", "さくら")]);
    setGauge(game.getCore(), 100);
    typePhrase(game, "ねこ");
    expect(game.triggerBurst().some((e) => e.type === "burstFired")).toBe(false);
    expect(step(game, 1_000).filter((e) => e.type === "burstFired")).toHaveLength(1);
  });

  it("打ち続けて消去が途切れなくても、段は落ちてくる", () => {
    const game = newGame("no-stall");
    startPlaying(game);
    const { hitStopMs, stepMs, fallMs } = DEFAULT_CONFIG.chain;
    const clearMs = hitStopMs + stepMs + fallMs;
    let rows = 0;
    for (let t = 0; t < 12_000; t += 10) {
      if (t % (clearMs - 20) < 10) {
        const next = game.getSnapshot().player.blocks.find((b) => b.state === "idle" && b.kind === "normal");
        const reading = PHRASES.find((p) => p.displayText === next?.displayText)?.readingKana;
        if (reading) typePhrase(game, reading);
      }
      rows += game.advance(10).filter((e) => e.type === "rowDropped").length;
    }
    expect(rows).toBeGreaterThanOrEqual(2);
  });
});

describe("連鎖ルール(v1から維持)", () => {
  it("3個直接消去 → 落下 → 4個自動連鎖(2 CHAIN)", () => {
    const game = newGame();
    startPlaying(game);
    const trigger = block(1, 0, "fire", 2);
    setBoard(game, [
      block(0, 0, "fire", 3),
      block(0, 1, "fire", 4),
      trigger,
      block(1, 1, "water", 5),
      block(0, 2, "water", 6),
      block(0, 3, "water", 7),
      block(0, 4, "water", 8),
    ]);
    typePhrase(game, trigger.readingKana);
    const events = game.advance(2000);
    const clears = events.filter((e) => e.type === "blocksCleared");
    expect(clears).toHaveLength(2);
    expect(clears[0]!.chain).toBe(1);
    expect(clears[1]!.chain).toBe(2);
    expect(game.getSnapshot().player.blocks).toHaveLength(0);
    expect(game.getSummary().maxChain).toBe(2);
  });
});

describe("特殊ブロック", () => {
  it("ボムは3×3を吹き飛ばす", () => {
    const game = newGame();
    startPlaying(game);
    const bomb = block(1, 1, null, 2, "bomb");
    setBoard(game, [
      bomb,
      block(0, 0, "fire", 3),
      block(0, 1, "water", 4),
      block(0, 2, "wind", 5),
      block(1, 0, "light", 6),
      block(1, 2, "fire", 7),
      block(2, 1, "water", 8),
      block(0, 4, "wind", 9), // 範囲外
    ]);
    typePhrase(game, bomb.readingKana);
    const events = game.advance(2000);
    const clears = events.filter((e) => e.type === "blocksCleared");
    expect(clears[0]!.cause).toBe("bomb");
    expect(clears[0]!.blocks).toHaveLength(7); // ボム + 周囲6個(範囲外1個は残る)
    expect(clears[0]!.chain).toBe(1);
  });

  it("プリズムは最多属性を全消しする", () => {
    const game = newGame();
    startPlaying(game);
    const prism = block(0, 0, null, 2, "prism");
    setBoard(game, [
      prism,
      block(0, 2, "fire", 3),
      block(0, 4, "fire", 4),
      block(2, 1, "fire", 5),
      block(0, 3, "water", 6),
    ]);
    typePhrase(game, prism.readingKana);
    const events = game.advance(2000);
    const clears = events.filter((e) => e.type === "blocksCleared");
    expect(clears[0]!.cause).toBe("prism");
    // プリズム + fire 3個
    expect(clears[0]!.blocks).toHaveLength(4);
    const remaining = game.getSnapshot().player.blocks;
    expect(remaining).toHaveLength(1);
    expect(remaining[0]!.attribute).toBe("water");
  });
});

describe("特殊ブロックのバランス調整(v3フィードバック対応, D-019)", () => {
  it("ボム・プリズムは盤面全体で同時に1個までしか存在しない", () => {
    const game = newGame("special-balance");
    const core = game.getCore() as unknown as {
      blocks: Block[];
      dropRow: () => void;
    };
    let maxConcurrentBomb = 0;
    let maxConcurrentPrism = 0;

    for (let i = 0; i < 200; i++) {
      core.dropRow();
      const bombs = core.blocks.filter((b) => b.kind === "bomb");
      const prisms = core.blocks.filter((b) => b.kind === "prism");
      maxConcurrentBomb = Math.max(maxConcurrentBomb, bombs.length);
      maxConcurrentPrism = Math.max(maxConcurrentPrism, prisms.length);
      // 次のドロップのためリセット(出現サンプリング用。盤面オーバーフローを避ける)
      core.blocks = [];
    }

    expect(maxConcurrentBomb).toBeLessThanOrEqual(1);
    expect(maxConcurrentPrism).toBeLessThanOrEqual(1);
  });

  it("ボム・プリズムの文章に多様性がある(短文固定を廃止)", () => {
    const game = newGame("special-variety");
    const core = game.getCore() as unknown as {
      blocks: Block[];
      dropRow: () => void;
    };
    const seenPhraseIds = new Set<string>();
    const seenTiers = new Set<string>();

    for (let i = 0; i < 200; i++) {
      core.dropRow();
      for (const b of core.blocks) {
        if (b.kind !== "bomb" && b.kind !== "prism") continue;
        seenPhraseIds.add(b.phraseId);
        const phrase = PHRASES.find((p) => p.id === b.phraseId);
        if (phrase) seenTiers.add(phrase.tier);
      }
      core.blocks = [];
    }

    // 十分な試行数を確保できていること(このテスト自体の健全性チェック)
    expect(seenPhraseIds.size).toBeGreaterThan(5);
    // short 固定だった旧実装なら standard/long は出現しない
    expect(seenTiers.has("standard") || seenTiers.has("long")).toBe(true);
  });
});

describe("TYPE BURST", () => {
  it("ゲージ満タンで下3行を吹き飛ばし、ゲージが0に戻る", () => {
    const game = newGame();
    startPlaying(game);
    setGauge(game.getCore(), 100);
    expect(game.getSnapshot().player.burstReady).toBe(true);
    const before = game.getSnapshot().player.blocks.length; // 36
    const events = [...game.triggerBurst(), ...game.advance(3000)];
    expect(events.some((e) => e.type === "burstFired")).toBe(true);
    const snapshot = game.getSnapshot().player;
    expect(snapshot.gauge).toBe(0);
    // 下3行(18個)が消え、上のブロックが落下している
    expect(snapshot.blocks.length).toBeLessThanOrEqual(before - 18 + 0);
    const burst = events.find((e) => e.type === "blocksCleared" && e.cause === "burst");
    expect(burst).toBeDefined();
  });

  it("ブロック消去でゲージが溜まる", () => {
    const game = newGame();
    startPlaying(game);
    const target = coreBlocks(game)[0]!;
    typePhrase(game, target.readingKana);
    game.advance(2000);
    expect(game.getSnapshot().player.gauge).toBeGreaterThan(0);
  });
});

describe("新規行の落下(v3)", () => {
  it("新しいブロックは各列の山の上に積まれ、既存ブロックは動かない", () => {
    const game = newGame();
    startPlaying(game);
    const before = coreBlocks(game).map((b) => ({ id: b.id, row: b.row, col: b.col }));
    const events: GameEvent[] = [];
    for (let i = 0; i < 60; i++) {
      events.push(...game.advance(100)); // 6秒(初回間隔5.5秒)
    }
    expect(events.some((e) => e.type === "rowDropped")).toBe(true);
    const after = coreBlocks(game);
    expect(after).toHaveLength(42);
    // 既存ブロックの位置は不変
    for (const prev of before) {
      const now = after.find((b) => b.id === prev.id);
      expect(now).toBeDefined();
      expect(now!.row).toBe(prev.row);
      expect(now!.col).toBe(prev.col);
    }
    // 新ブロックは各列の7段目(row 6)に載る
    const added = after.filter((b) => !before.some((p) => p.id === b.id));
    expect(added).toHaveLength(6);
    for (const b of added) {
      expect(b.row).toBe(6);
    }
  });
});

describe("選択キャンセル(v3)", () => {
  it("Escキャンセルでロックと入力バッファが解除され、ミス扱いにならない", () => {
    const game = newGame();
    startPlaying(game);
    // ランダムな語彙プールの先頭語に依存せず、途中入力を確実に観測する。
    const target: Block = {
      id: 9_999,
      kind: "normal",
      attribute: "fire",
      phraseId: "selection-cancel-test",
      displayText: "テスト入力",
      readingKana: "てすとにゅうりょく",
      row: 0,
      col: 0,
    };
    setBoard(game, [target]);
    const romaji = new TypingAutomaton(target.readingKana).getCanonicalRomaji();
    // 途中まで入力
    const events: GameEvent[] = [];
    for (const key of romaji.slice(0, 4)) {
      events.push(...game.feedKey(key));
    }
    expect(game.getSnapshot().player.typedRomaji.length).toBe(4);
    const cancelEvents = game.cancelSelection();
    expect(cancelEvents.some((e) => e.type === "selectionCancelled")).toBe(true);
    const s = game.getSnapshot().player;
    expect(s.lockedBlockId).toBeNull();
    expect(s.candidateBlockIds).toHaveLength(0);
    expect(s.typedRomaji).toBe("");
    expect(s.accuracy).toBe(1); // キャンセルはミスではない
  });
});

describe("候補入力中のミス", () => {
  it("同じ入力で候補が複数残っている途中にミスしても、入力済みの候補を解除しない", () => {
    const game = newGame("keep-ambiguous-selection-after-miss");
    startPlaying(game);
    const first: Block = {
      id: 9_997,
      kind: "normal",
      attribute: "fire",
      phraseId: "duplicate-reading-a",
      displayText: "あいうえお",
      readingKana: "あいうえお",
      row: 0,
      col: 0,
    };
    const second: Block = { ...first, id: 9_998, phraseId: "duplicate-reading-b", col: 1 };
    setBoard(game, [first, second]);

    game.feedKey("a");
    expect(game.getSnapshot().player.candidateBlockIds).toEqual([first.id, second.id]);
    expect(game.getSnapshot().player.typedRomaji).toBe("a");

    const events = game.feedKey("z");
    const afterMiss = game.getSnapshot().player;
    expect(events.some((event) => event.type === "keyRejected")).toBe(true);
    expect(events.some((event) => event.type === "selectionReset")).toBe(false);
    expect(afterMiss.candidateBlockIds).toEqual([first.id, second.id]);
    expect(afterMiss.typedRomaji).toBe("a");

    game.feedKey("i");
    expect(game.getSnapshot().player.typedRomaji).toBe("ai");
  });

  it("行上昇後も曖昧候補と入力済みprefixを保持し、新規ブロックを候補へ追加しない", () => {
    const game = newGame("keep-ambiguous-selection-after-rise");
    startPlaying(game);
    const first: Block = {
      id: 9_991,
      kind: "normal",
      attribute: "fire",
      phraseId: "rise-duplicate-reading-a",
      displayText: "あいうえお",
      readingKana: "あいうえお",
      row: 0,
      col: 0,
    };
    const second: Block = { ...first, id: 9_990, phraseId: "rise-duplicate-reading-b", col: 1 };
    setBoard(game, [first, second]);
    const core = game.getCore() as unknown as { dropRow: () => void; blocks: Block[] };
    const romaji = new TypingAutomaton(first.readingKana).getCanonicalRomaji();

    game.feedKey(romaji[0]!);
    expect(game.getSnapshot().player.candidateBlockIds).toEqual([first.id, second.id]);
    expect(game.getSnapshot().player.typedRomaji).toBe(romaji[0]);

    core.dropRow();
    const afterDrop = game.getSnapshot().player;
    expect(afterDrop.candidateBlockIds).toEqual([first.id, second.id]);
    expect(afterDrop.typedRomaji).toBe(romaji[0]);
    expect(afterDrop.blocks.filter((item) => ![first.id, second.id].includes(item.id))).toHaveLength(6);

    const events: GameEvent[] = [];
    for (const key of romaji.slice(1)) events.push(...game.feedKey(key));
    const completed = events.find((event) => event.type === "phraseCompleted");
    expect(completed?.type).toBe("phraseCompleted");
    if (completed?.type === "phraseCompleted") {
      expect(completed.perfect).toBe(true);
    }
  });

  it("妨害着弾後も曖昧候補と入力済みprefixを保持し、妨害を候補へ追加しない", () => {
    const game = newGame("keep-ambiguous-selection-after-garbage");
    startPlaying(game);
    const first: Block = {
      id: 9_989,
      kind: "normal",
      attribute: "fire",
      phraseId: "garbage-duplicate-reading-a",
      displayText: "あいうえお",
      readingKana: "あいうえお",
      row: 0,
      col: 0,
    };
    const second: Block = { ...first, id: 9_988, phraseId: "garbage-duplicate-reading-b", col: 1 };
    setBoard(game, [first, second]);
    const core = game.getCore();
    core.pauseRise = true;
    const romaji = new TypingAutomaton(first.readingKana).getCanonicalRomaji();

    game.feedKey(romaji[0]!);
    core.receiveGarbage(1);
    core.advance(DEFAULT_CONFIG.garbage.dropDelayMs);

    const afterDrop = core.getSnapshot();
    expect(afterDrop.candidateBlockIds).toEqual([first.id, second.id]);
    expect(afterDrop.typedRomaji).toBe(romaji[0]);
    expect(afterDrop.blocks.filter((item) => ![first.id, second.id].includes(item.id))).toHaveLength(1);

    const events: GameEvent[] = [];
    for (const key of romaji.slice(1)) events.push(...game.feedKey(key));
    expect(events.some((event) => event.type === "phraseCompleted")).toBe(true);
  });

  it("アイドル中の誤入力は次の単語のPERFECTを壊さない", () => {
    const game = newGame("idle-miss-does-not-poison-perfect");
    startPlaying(game);
    const target: Block = {
      id: 9_996,
      kind: "normal",
      attribute: "fire",
      phraseId: "idle-miss-target",
      displayText: "あいうえお",
      readingKana: "あいうえお",
      row: 0,
      col: 0,
    };
    setBoard(game, [target]);

    // まだ単語の入力を始めていない状態での誤キー。
    game.feedKey("q");
    const events = typePhrase(game, target.readingKana);
    const completed = events.find((event) => event.type === "phraseCompleted");

    expect(completed?.type).toBe("phraseCompleted");
    if (completed?.type === "phraseCompleted") {
      expect(completed.perfect).toBe(true);
    }
    expect(game.getSnapshot().player.accuracy).toBeLessThan(1);
  });

  it("ミス後に明示キャンセルすると、次の単語は新しいPERFECT試行になる", () => {
    const game = newGame("cancel-clears-phrase-miss");
    startPlaying(game);
    const target: Block = {
      id: 9_995,
      kind: "normal",
      attribute: "fire",
      phraseId: "cancel-miss-target",
      displayText: "あいうえお",
      readingKana: "あいうえお",
      row: 0,
      col: 0,
    };
    setBoard(game, [target]);

    game.feedKey("a");
    game.feedKey("q"); // 入力開始後のミスは、この試行だけをPERFECT対象外にする
    game.cancelSelection();
    const events = typePhrase(game, target.readingKana);
    const completed = events.find((event) => event.type === "phraseCompleted");

    expect(completed?.type).toBe("phraseCompleted");
    if (completed?.type === "phraseCompleted") {
      expect(completed.perfect).toBe(true);
    }
  });

  it.each([false, true])("連鎖補助=%s: 行上昇中もロックと入力途中を維持し、同じ試行のミスをPERFECTに反映する", (chainFriendlyDrops) => {
    const game = new SurvivalGame("rise-keeps-phrase-attempt", PHRASES, GARBAGE_PHRASES, "normal", DEFAULT_CONFIG, { chainFriendlyDrops });
    startPlaying(game);
    const target: Block = {
      id: 9_994,
      kind: "normal",
      attribute: "fire",
      phraseId: "rise-miss-target",
      displayText: "あいうえお",
      readingKana: "あいうえお",
      row: 0,
      col: 0,
    };
    setBoard(game, [target]);
    const core = game.getCore() as unknown as { dropRow: () => void; blocks: Block[] };
    const romaji = new TypingAutomaton(target.readingKana).getCanonicalRomaji();

    game.feedKey(romaji[0]!);
    game.feedKey("q"); // 入力途中のミスは同じ試行に記録する
    const beforeDrop = game.getSnapshot().player;
    expect(beforeDrop.lockedBlockId).toBe(target.id);
    expect(beforeDrop.typedRomaji).toBe(romaji[0]);

    core.dropRow();
    const afterDrop = game.getSnapshot().player;
    expect(afterDrop.lockedBlockId).toBe(target.id);
    expect(afterDrop.candidateBlockIds).toEqual([target.id]);
    expect(afterDrop.typedRomaji).toBe(romaji[0]);
    const persisted = core.blocks.find((block) => block.id === target.id);
    expect(persisted).toMatchObject({ row: target.row, col: target.col });

    const events: GameEvent[] = [];
    for (const key of romaji.slice(1)) events.push(...game.feedKey(key));
    const completed = events.find((event) => event.type === "phraseCompleted");

    expect(completed?.type).toBe("phraseCompleted");
    if (completed?.type === "phraseCompleted") {
      expect(completed.perfect).toBe(false);
    }
  });

  it("妨害着弾中も入力途中とミス状態を維持し、同じ試行のPERFECT判定に反映する", () => {
    const game = newGame("garbage-keeps-phrase-attempt");
    startPlaying(game);
    const target: Block = {
      id: 9_993,
      kind: "normal",
      attribute: "fire",
      phraseId: "garbage-miss-target",
      displayText: "あいうえお",
      readingKana: "あいうえお",
      row: 0,
      col: 0,
    };
    setBoard(game, [target]);
    const core = game.getCore();
    core.pauseRise = true;
    const romaji = new TypingAutomaton(target.readingKana).getCanonicalRomaji();

    game.feedKey(romaji[0]!);
    game.feedKey("q");
    const beforeDrop = core.getSnapshot();
    expect(beforeDrop.lockedBlockId).toBe(target.id);
    expect(beforeDrop.typedRomaji).toBe(romaji[0]);
    core.receiveGarbage(1);
    core.advance(DEFAULT_CONFIG.garbage.dropDelayMs);
    const afterDrop = core.getSnapshot();
    expect(afterDrop.lockedBlockId).toBe(target.id);
    expect(afterDrop.candidateBlockIds).toEqual([target.id]);
    expect(afterDrop.typedRomaji).toBe(romaji[0]);

    const events: GameEvent[] = [];
    for (const key of romaji.slice(1)) events.push(...game.feedKey(key));
    const completed = events.find((event) => event.type === "phraseCompleted");

    expect(completed?.type).toBe("phraseCompleted");
    if (completed?.type === "phraseCompleted") {
      expect(completed.perfect).toBe(false);
    }
  });
});

describe("ALL CLEAR(v3)", () => {
  it("全消しでボーナスとゲージ回復、次の行がすぐ降る", () => {
    const game = newGame();
    startPlaying(game);
    const trigger = block(1, 0, "fire", 2);
    setBoard(game, [block(0, 0, "fire", 3), block(0, 1, "fire", 4), trigger]);
    const scoreBefore = game.getSnapshot().player.score;
    typePhrase(game, trigger.readingKana);
    const events = game.advance(1000);
    const allClear = events.find((e) => e.type === "allClear");
    expect(allClear).toBeDefined();
    const s = game.getSnapshot().player;
    expect(s.score).toBeGreaterThanOrEqual(scoreBefore + 5000);
    expect(s.gauge).toBeGreaterThanOrEqual(0.5);
    // 全消し後は600ms以内に次の行が降ってくる
    const dropEvents = game.advance(700);
    expect(dropEvents.some((e) => e.type === "rowDropped")).toBe(true);
  });

  it("満杯スコアアタックは全消し直後に満杯盤面を再生成する", () => {
    const game = new SurvivalGame(
      "daily-refill",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { timeLimitMs: 120_000, fullBoardScoreAttack: true },
    );
    startPlaying(game);
    const trigger = block(0, 0, "fire", 12);
    setBoard(game, [trigger]);

    typePhrase(game, trigger.readingKana);
    const events = game.advance(1000);
    const player = game.getSnapshot().player;

    expect(events.some((event) => event.type === "allClear")).toBe(true);
    expect(player.blocks).toHaveLength(DEFAULT_CONFIG.columns * DEFAULT_CONFIG.visibleRows);
    expect(player.blocks.filter((item) => item.kind === "bomb")).toHaveLength(1);
    expect(player.blocks.filter((item) => item.kind === "prism")).toHaveLength(1);
    expect(player.danger).toBe(false);
  });
});

describe("レベルアップ(v3)", () => {
  it("30秒生存でレベル2になりボーナスが入る", () => {
    const game = newGame();
    startPlaying(game);
    setBoard(game, []); // 盤面を空にして長く生存させる
    const events: GameEvent[] = [];
    for (let i = 0; i < 320; i++) {
      events.push(...game.advance(100)); // 32秒
    }
    const levelUp = events.find((e) => e.type === "levelUp");
    expect(levelUp).toBeDefined();
    if (levelUp?.type === "levelUp") {
      expect(levelUp.level).toBe(2);
      expect(levelUp.bonus).toBeGreaterThan(0);
    }
    expect(game.getSnapshot().mode === "survival" && game.getSnapshot().level).toBe(2);
  });
});

describe("難易度(D-032, D-033, D-039, D-040, D-065, D-066)", () => {
  it("行上昇の速さは難易度に関わらず共通(易しい難易度でも無限に生存できてしまわないように)", () => {
    const easy = new SurvivalGame("diff-easy", PHRASES, GARBAGE_PHRASES, "easy");
    const normal = new SurvivalGame("diff-normal", PHRASES, GARBAGE_PHRASES, "normal");
    const hard = new SurvivalGame("diff-hard", PHRASES, GARBAGE_PHRASES, "hard");
    const god = new SurvivalGame("diff-god", PHRASES, GARBAGE_PHRASES, "god");
    startPlaying(easy);
    startPlaying(normal);
    startPlaying(hard);
    startPlaying(god);
    easy.advance(20_000);
    normal.advance(20_000);
    hard.advance(20_000);
    god.advance(20_000);
    const easyInterval = easy.getCore().currentRiseInterval();
    const normalInterval = normal.getCore().currentRiseInterval();
    const hardInterval = hard.getCore().currentRiseInterval();
    const godInterval = god.getCore().currentRiseInterval();
    expect(easyInterval).toBe(normalInterval);
    expect(normalInterval).toBe(hardInterval);
    expect(hardInterval).toBe(godInterval);
  });

  it("easyはほぼ全てmicro tier(単語レベル)の文章になる(D-040: 寿司打を参考にした短さ)", () => {
    const game = new SurvivalGame("diff-easy-micro", PHRASES, GARBAGE_PHRASES, "easy");
    const core = game.getCore() as unknown as { blocks: Block[]; dropRow: () => void };
    let microCount = 0;
    let total = 0;
    for (let i = 0; i < 100; i++) {
      core.dropRow();
      for (const b of core.blocks) {
        if (b.kind !== "normal") continue;
        const phrase = PHRASES.find((p) => p.id === b.phraseId);
        if (!phrase) continue;
        total += 1;
        if (phrase.tier === "micro") microCount += 1;
      }
      core.blocks = [];
    }
    expect(microCount / total).toBeGreaterThan(0.6);
  });

  it("中級ではlong tierが出ず、神級ではlong tierだけが出る", () => {
    for (const [difficulty, expectedLongRatio] of [
      ["normal", 0],
      ["god", 1],
    ] as const) {
      const game = new SurvivalGame(`diff-long-${difficulty}`, PHRASES, GARBAGE_PHRASES, difficulty);
      const core = game.getCore() as unknown as { blocks: Block[]; dropRow: () => void };
      let longCount = 0;
      let total = 0;
      for (let i = 0; i < 100; i++) {
        core.dropRow();
        for (const b of core.blocks) {
          if (b.kind !== "normal") continue;
          const phrase = PHRASES.find((p) => p.id === b.phraseId);
          if (!phrase) continue;
          total += 1;
          if (phrase.tier === "long") longCount += 1;
        }
        core.blocks = [];
      }
      expect(longCount / total).toBe(expectedLongRatio);
    }
  });

  it("文章の平均的な長さは初級 < 中級 < 上級 < 神級になる", () => {
    const tierWeight: Record<string, number> = { micro: 1, short: 2, standard: 3, long: 4 };

    function averageTierWeight(difficulty: "easy" | "normal" | "hard" | "god"): number {
      const game = new SurvivalGame(`diff-tier-${difficulty}`, PHRASES, GARBAGE_PHRASES, difficulty);
      const core = game.getCore() as unknown as { blocks: Block[]; dropRow: () => void };
      let weightSum = 0;
      let total = 0;
      for (let i = 0; i < 100; i++) {
        core.dropRow();
        for (const b of core.blocks) {
          if (b.kind !== "normal") continue;
          const phrase = PHRASES.find((p) => p.id === b.phraseId);
          if (!phrase) continue;
          total += 1;
          weightSum += tierWeight[phrase.tier] ?? 0;
        }
        core.blocks = [];
      }
      return weightSum / total;
    }

    const easy = averageTierWeight("easy");
    const normal = averageTierWeight("normal");
    const hard = averageTierWeight("hard");
    const god = averageTierWeight("god");

    expect(easy).toBeLessThan(normal);
    expect(normal).toBeLessThan(hard);
    expect(hard).toBeLessThan(god);
  });

  it("生成された盤面には入力完成形の前方一致衝突がない", () => {
    for (const difficulty of ["easy", "normal", "hard", "god"] as const) {
      const game = new SurvivalGame(`no-prefix-${difficulty}`, PHRASES, GARBAGE_PHRASES, difficulty);
      const blocks = coreBlocks(game);
      for (let i = 0; i < blocks.length; i++) {
        for (let j = i + 1; j < blocks.length; j++) {
          expect(
            TypingAutomaton.hasCompletionPrefixConflict(
              blocks[i]!.readingKana,
              blocks[j]!.readingKana,
            ),
          ).toBe(false);
        }
      }
    }
  });

  it("getSummaryが選択した難易度を返す", () => {
    const game = new SurvivalGame("diff-summary", PHRASES, GARBAGE_PHRASES, "hard");
    startPlaying(game);
    expect(game.getSummary().difficulty).toBe("hard");
  });

  it("難易度未指定時はnormal相当で動作する(後方互換)", () => {
    const game = new SurvivalGame("diff-default", PHRASES, GARBAGE_PHRASES);
    startPlaying(game);
    expect(game.getSummary().difficulty).toBe("normal");
  });
});

describe("大連鎖スローモー(D-051)", () => {
  function setResolving(game: SurvivalGame, resolving: Record<string, unknown>): void {
    (game.getCore() as unknown as { resolving: unknown }).resolving = resolving;
  }

  it("拡張ヒットストップの長さは深さに応じて伸び、上限で頭打ちになる", () => {
    const core = newGame("hitstop-calc").getCore() as unknown as {
      bigChainHitStopMs: (depth: number) => number;
    };
    expect(core.bigChainHitStopMs(5)).toBe(260);
    expect(core.bigChainHitStopMs(6)).toBe(300);
    expect(core.bigChainHitStopMs(10)).toBe(260 + 5 * 40);
    expect(core.bigChainHitStopMs(20)).toBe(500); // 上限で頭打ち
  });

  it("5連鎖に到達すると即座には確定させず、拡張ヒットストップの間だけ待ってから確定する", () => {
    const game = newGame("big-chain-hitstop");
    startPlaying(game);
    setBoard(game, [
      block(0, 0, "fire", 2),
      block(0, 1, "fire", 3),
      block(1, 0, "fire", 4),
      block(1, 1, "fire", 5),
    ]);
    // 「falling ステージ・現在4連鎖目」から続きを再現する(実際の多段カスケードを手で
    // 組む代わりに、他のテストと同様 resolving state を直接差し替える手法を使う)
    setResolving(game, {
      stage: "falling",
      stageMsLeft: 0,
      chainDepth: 4,
      clearingBlocks: [],
      largestGroupSize: 0,
      cause: "auto",
      fromBurst: false,
      coloredCleared: 0,
      garbageDestroyed: 0,
      maxGroupSize: 4,
    });

    // 5連鎖目に入るが、拡張ヒットストップ(260ms)の間はまだ blocksCleared が来ない
    const events1 = game.advance(10);
    expect(events1.some((e) => e.type === "blocksCleared")).toBe(false);
    expect(game.getSnapshot().player.bigChainImpact).toBe(true);

    const events2 = game.advance(200); // 合計210ms、まだ260ms未満
    expect(events2.some((e) => e.type === "blocksCleared")).toBe(false);

    const events3 = game.advance(100); // 合計310ms > 260ms
    const clear = events3.find((e) => e.type === "blocksCleared");
    expect(clear).toBeDefined();
    if (clear?.type === "blocksCleared") {
      expect(clear.chain).toBe(5);
    }
    expect(game.getSnapshot().player.bigChainImpact).toBe(false);
  });
});

describe("フィーバータイム(D-052)", () => {
  function setResolving(game: SurvivalGame, resolving: Record<string, unknown>): void {
    (game.getCore() as unknown as { resolving: unknown }).resolving = resolving;
  }

  it("6連鎖以上を達成するとフィーバーが開始し、スコア倍率がかかる", () => {
    const game = newGame("fever-trigger");
    startPlaying(game);
    setBoard(game, [
      block(0, 0, "fire", 2),
      block(0, 1, "fire", 3),
      block(1, 0, "fire", 4),
      block(1, 1, "fire", 5),
    ]);
    setResolving(game, {
      stage: "falling",
      stageMsLeft: 0,
      chainDepth: 5,
      clearingBlocks: [],
      largestGroupSize: 0,
      cause: "auto",
      fromBurst: false,
      coloredCleared: 0,
      garbageDestroyed: 0,
      maxGroupSize: 5,
    });

    expect(game.getSnapshot().player.feverActive).toBe(false);
    const events = game.advance(1000); // 拡張ヒットストップ+clearing+fallingを消化するのに十分
    expect(events.some((e) => e.type === "feverStarted")).toBe(true);
    const finished = events.find((e) => e.type === "chainFinished");
    expect(finished?.type === "chainFinished" && finished.depth).toBe(6);
    expect(game.getSnapshot().player.feverActive).toBe(true);
    expect(game.getSnapshot().player.feverMsLeft).toBe(8000);
    expect(game.getSnapshot().player.feverDurationMs).toBe(DEFAULT_CONFIG.fever.durationMs);
  });

  it("フィーバー中は打鍵の得点がscoreMultiplier倍になる", () => {
    const game = newGame("fever-score");
    startPlaying(game);
    const core = game.getCore();

    const trigger = block(0, 0, "fire", 2);
    setBoard(game, [trigger]);
    const key1 = new TypingAutomaton(trigger.readingKana).getCanonicalRomaji().charAt(0);
    const before1 = game.getSnapshot().player.score;
    game.feedKey(key1);
    expect(game.getSnapshot().player.score - before1).toBe(10); // score.perCorrectKey

    const trigger2 = block(0, 0, "fire", 3);
    setBoard(game, [trigger2]);
    (core as unknown as { feverMsLeft: number }).feverMsLeft = 8000;
    const key2 = new TypingAutomaton(trigger2.readingKana).getCanonicalRomaji().charAt(0);
    const before2 = game.getSnapshot().player.score;
    game.feedKey(key2);
    expect(game.getSnapshot().player.score - before2).toBe(20); // 2倍
  });

  it("フィーバーは残り時間が0になると自動終了しfeverEndedを発火する", () => {
    const game = newGame("fever-end");
    startPlaying(game);
    const core = game.getCore();
    (core as unknown as { feverMsLeft: number }).feverMsLeft = 500;
    expect(game.getSnapshot().player.feverActive).toBe(true);

    const events = game.advance(500);
    expect(events.some((e) => e.type === "feverEnded")).toBe(true);
    expect(game.getSnapshot().player.feverActive).toBe(false);
    expect(game.getSnapshot().player.feverMsLeft).toBe(0);
  });
});

describe("決定論", () => {
  it("同じSeedと同じ操作列から同じ結果になる", () => {
    const script = "shiryouwokakuninsuruhonwoyomimasuasupiko";
    const run = () => {
      const game = newGame("replay-2");
      game.advance(3000);
      for (const key of script) {
        game.feedKey(key);
        game.advance(50);
      }
      game.advance(120000);
      return JSON.stringify(game.getSummary());
    };
    expect(run()).toBe(run());
  });
});

describe("タイピング分析(D-048)", () => {
  it("正しい打鍵とミスを記録し、キーごとのミス率を計算する", () => {
    const game = newGame("analysis-1");
    startPlaying(game);
    const trigger = block(1, 0, "fire", 2);
    setBoard(game, [trigger]);
    const romaji = new TypingAutomaton(trigger.readingKana).getCanonicalRomaji();
    const firstKey = romaji.charAt(0);
    const wrongKey = firstKey === "z" ? "q" : "z";

    game.feedKey(wrongKey);
    for (const key of romaji) game.feedKey(key);

    const analysis = game.getSummary().analysis;
    expect(analysis.totalKeystrokes).toBe(romaji.length + 1);
    expect(analysis.correctKeystrokes).toBe(romaji.length);
    expect(analysis.incorrectKeystrokes).toBe(1);
    expect(analysis.accuracy).toBeCloseTo(romaji.length / (romaji.length + 1));

    const wrongStat = analysis.keyStats.find((k) => k.key === wrongKey);
    expect(wrongStat).toBeDefined();
    expect(wrongStat!.incorrect).toBe(1);
    expect(wrongStat!.missRate).toBe(1);
  });

  it("正解キー間の平均間隔(打鍵ペース)を計算する", () => {
    const game = newGame("analysis-2");
    startPlaying(game);
    const trigger = block(1, 0, "fire", 3);
    setBoard(game, [trigger]);
    const romaji = new TypingAutomaton(trigger.readingKana).getCanonicalRomaji();

    for (const key of romaji) {
      game.advance(100);
      game.feedKey(key);
    }

    const analysis = game.getSummary().analysis;
    expect(analysis.averageIntervalMs).toBeGreaterThan(0);
    expect(analysis.averageIntervalMs).toBeCloseTo(100, -1);
  });

  it("試行回数が少ないキーはweakKeysの対象から除外される", () => {
    const game = newGame("analysis-3");
    startPlaying(game);
    const trigger = block(1, 0, "fire", 4);
    setBoard(game, [trigger]);
    const romaji = new TypingAutomaton(trigger.readingKana).getCanonicalRomaji();
    const firstKey = romaji.charAt(0);
    const wrongKey = firstKey === "z" ? "q" : "z";

    // 1回だけミスさせる(閾値未満なのでweakKeysには出ない想定)
    game.feedKey(wrongKey);
    for (const key of romaji) game.feedKey(key);

    const analysis = game.getSummary().analysis;
    expect(analysis.weakKeys.find((k) => k.key === wrongKey)).toBeUndefined();
  });

  it("一度もミスしていないキーはweakKeysに含まれない(D-049)", () => {
    const game = newGame("analysis-no-miss");
    startPlaying(game);
    const trigger = block(1, 0, "fire", 5);
    setBoard(game, [trigger]);
    const romaji = new TypingAutomaton(trigger.readingKana).getCanonicalRomaji();

    // 一度もミスせず正解のみで打鍵回数を稼ぐ(試行回数の閾値は満たすがミスはゼロ)
    for (const key of romaji) game.feedKey(key);

    const analysis = game.getSummary().analysis;
    for (const k of analysis.weakKeys) {
      expect(k.incorrect).toBeGreaterThan(0);
    }
  });

  it("手・指ごとのミス統計を正しく集計する(D-049)", () => {
    const game = newGame("analysis-hand");
    startPlaying(game);
    setBoard(game, []); // 盤面を空にして全キーを確実にミスさせる
    game.feedKey("q"); // left-pinky
    game.feedKey("q"); // left-pinky
    game.feedKey("p"); // right-pinky

    const analysis = game.getSummary().analysis;
    const leftHand = analysis.handStats.find((h) => h.hand === "left")!;
    const rightHand = analysis.handStats.find((h) => h.hand === "right")!;
    expect(leftHand.incorrect).toBe(2);
    expect(rightHand.incorrect).toBe(1);

    const leftPinky = analysis.fingerStats.find((f) => f.finger === "left-pinky")!;
    expect(leftPinky.incorrect).toBe(2);
    expect(leftPinky.missRate).toBe(1);
    const rightPinky = analysis.fingerStats.find((f) => f.finger === "right-pinky")!;
    expect(rightPinky.incorrect).toBe(1);
    // 押されていない指も0件のまま結果に含まれる
    const rightMiddle = analysis.fingerStats.find((f) => f.finger === "right-middle")!;
    expect(rightMiddle.correct + rightMiddle.incorrect).toBe(0);
  });

  it("前半・後半の打鍵統計を経過時間の中間点で分割する(D-049)", () => {
    const game = newGame("analysis-segment");
    startPlaying(game);
    setBoard(game, []);
    game.feedKey("q"); // atMs=0
    game.advance(1000);
    game.feedKey("p"); // atMs=1000

    const analysis = game.getSummary().analysis;
    expect(analysis.firstHalf.keystrokes).toBe(1);
    expect(analysis.secondHalf.keystrokes).toBe(1);
    expect(analysis.firstHalf.keystrokes + analysis.secondHalf.keystrokes).toBe(
      analysis.totalKeystrokes,
    );
  });
});

describe("開始カウントダウン(D-089)", () => {
  /** 実際のrAFに近い刻みで1フレームずつ進め、発火したtickと画面表示を並べて集める */
  function collectCountdown(game: SurvivalGame): { ticks: number[]; shown: number[] } {
    const ticks: number[] = [];
    const shown: number[] = [];
    for (let i = 0; i < 240; i++) {
      for (const event of game.advance(16.7)) {
        if (event.type === "countdownTick") ticks.push(event.secondsLeft);
      }
      const snapshot = game.getSnapshot();
      if (snapshot.phase !== "countdown") break;
      // BoardRenderer.drawOverlay と同じ式で「画面に出ている数字」を再現する
      shown.push(Math.max(1, Math.ceil(snapshot.countdownMsLeft / 1000)));
    }
    return { ticks, shown };
  }

  it("表示される数字と同じ回数・同じ値の音が鳴る(3・2・1)", () => {
    const { ticks, shown } = collectCountdown(newGame("countdown-sync"));

    // 画面に出る数字は 3 → 2 → 1 の3種類
    expect([...new Set(shown)]).toEqual([3, 2, 1]);
    // 音も同じ3回・同じ値。以前は最初の「3」だけ鳴らず [2, 1] になっていた
    expect(ticks).toEqual([3, 2, 1]);
  });

  it("カウントダウン終了時にstartedが発火し、プレイ状態へ移る", () => {
    const game = newGame("countdown-start");
    const events: GameEvent[] = [];
    for (let i = 0; i < 240 && game.getSnapshot().phase === "countdown"; i++) {
      events.push(...game.advance(16.7));
    }
    expect(events.filter((e) => e.type === "started")).toHaveLength(1);
    expect(game.getSnapshot().phase).toBe("playing");
  });
});

describe("新しいリプレイ性コア機能", () => {
  it("CHAIN VISIONは上位3候補を返し、読み取りだけでは状態を変えない", () => {
    const game = new SurvivalGame(
      "chain-vision",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { enableChainVision: true },
    );
    startPlaying(game);
    const trigger = block(0, 0, "fire", 2);
    setBoard(game, [
      trigger,
      block(0, 1, "fire", 3),
      block(0, 2, "fire", 4),
      block(1, 0, "water", 5),
      block(1, 1, "water", 6),
      block(1, 2, "water", 7),
      block(1, 3, "water", 8),
      block(4, 5, null, 9),
    ]);

    const before = game.getSnapshot().player;
    const first = before.chainPreviews;
    const second = game.getSnapshot().player.chainPreviews;

    expect(first).toHaveLength(3);
    expect(first[0]!.blockId).toBe(trigger.id);
    expect(first[0]!.directGroupSize).toBe(3);
    expect(first[0]!.predictedDepth).toBe(2);
    expect(first[0]!.predictedClearedCount).toBe(7);
    expect(second).toEqual(first);
    expect(game.getSnapshot().player.score).toBe(before.score);
    expect(game.getSnapshot().player.burstCharge).toBe(before.burstCharge);
  });

  it("CHAIN VISIONは無効時に空配列を返し、特殊ブロックも候補に含める", () => {
    const disabled = newGame("chain-vision-off");
    expect(disabled.getSnapshot().player.chainPreviews).toEqual([]);

    const game = new SurvivalGame(
      "chain-vision-specials",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { enableChainVision: true },
    );
    startPlaying(game);
    const bomb = block(0, 0, null, 2, "bomb");
    const prism = block(4, 5, null, 3, "prism");
    setBoard(game, [bomb, prism, block(0, 1, "fire", 4)]);
    const kinds = game.getSnapshot().player.chainPreviews.map((preview) => preview.kind);
    expect(kinds).toContain("bomb");
    expect(kinds).toContain("prism");
    expect(kinds).not.toContain("garbage");
  });

  it("CHAIN VISIONは単独消去(0 chain)を候補にしない", () => {
    const game = new SurvivalGame(
      "chain-vision-single-clear",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { enableChainVision: true },
    );
    startPlaying(game);
    setBoard(game, [
      block(0, 0, "fire", 2),
      block(1, 0, "water", 3),
      block(2, 0, "wind", 4),
      block(3, 0, "light", 5),
    ]);
    expect(game.getSnapshot().player.chainPreviews).toEqual([]);
  });

  it("CHAIN VISIONは同一盤面でキャッシュし、盤面変更後に再計算する", () => {
    const game = new SurvivalGame(
      "chain-vision-cache",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { enableChainVision: true },
    );
    startPlaying(game);
    const core = game.getCore() as unknown as {
      blocks: Block[];
      dropRow: () => void;
      chainPreviewCache: { previews: unknown[] } | null;
    };
    const firstSnapshot = game.getSnapshot().player;
    const firstCache = core.chainPreviewCache;
    expect(firstCache).not.toBeNull();
    const repeatedSnapshot = game.getSnapshot().player;
    expect(core.chainPreviewCache).toBe(firstCache);
    expect(repeatedSnapshot.chainPreviews).toEqual(firstSnapshot.chainPreviews);
    expect(repeatedSnapshot.score).toBe(firstSnapshot.score);
    expect(repeatedSnapshot.burstCharge).toBe(firstSnapshot.burstCharge);

    // 通常の盤面変更経路(dropRow)ではキャッシュが無効化され、次回取得時に再計算される。
    core.blocks = [];
    core.dropRow();
    expect(core.chainPreviewCache).toBeNull();
    game.getSnapshot();
    expect(core.chainPreviewCache).not.toBe(firstCache);
  });

  it("BURST OVERDRIVEは100/125/150の境界でtierが変わり、MAXは5行を消す", () => {
    const game = new SurvivalGame(
      "burst-overdrive",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { enableBurstOvercharge: true },
    );
    startPlaying(game);
    const core = game.getCore();
    setGauge(core, 99);
    expect(game.getSnapshot().player.burstTier).toBe("charging");
    setGauge(core, 100);
    expect(game.getSnapshot().player.burstTier).toBe("ready");
    setGauge(core, 125);
    expect(game.getSnapshot().player.burstTier).toBe("power");
    setGauge(core, 150);
    expect(game.getSnapshot().player.burstTier).toBe("max");
    expect(game.getSnapshot().player.gauge).toBe(1);
    expect(game.getSnapshot().player.burstCharge).toBe(150);

    setBoard(game, [
      block(0, 0, "fire", 2),
      block(1, 0, "water", 3),
      block(2, 0, "wind", 4),
      block(3, 0, "light", 5),
      block(4, 0, "fire", 6),
    ]);
    const events = game.triggerBurst();
    const fired = events.find((event) => event.type === "burstFired");
    expect(fired?.type).toBe("burstFired");
    if (fired?.type === "burstFired") {
      expect(fired.tier).toBe("max");
      expect(fired.rows).toBe(5);
      expect(fired.scoreGained).toBe(DEFAULT_CONFIG.special.burstBaseScore);
    }
    expect(game.getSnapshot().player.burstCharge).toBe(0);
    expect(game.getSnapshot().player.burstTier).toBe("charging");
  });

  it("ゲージ加算時にburstReadyとtier変更イベントを発火する", () => {
    const game = new SurvivalGame(
      "burst-events",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { enableBurstOvercharge: true },
    );
    startPlaying(game);
    const core = game.getCore() as unknown as {
      addGauge: (amount: number) => void;
      gauge: number;
      drainEvents: () => GameEvent[];
    };
    core.gauge = 99;
    core.addGauge(1);
    const readyEvents = core.drainEvents();
    expect(readyEvents.some((event) => event.type === "burstReady")).toBe(true);
    expect(readyEvents.some((event) => event.type === "burstTierChanged" && event.tier === "ready")).toBe(true);
    core.addGauge(25);
    expect(core.drainEvents().some((event) => event.type === "burstTierChanged" && event.tier === "power")).toBe(true);
    core.addGauge(25);
    expect(core.drainEvents().some((event) => event.type === "burstTierChanged" && event.tier === "max")).toBe(true);
  });

  it("危険状態から5連鎖以上で脱出するとCLUTCH CLEARを一度だけ発火する", () => {
    const game = new SurvivalGame(
      "clutch-clear",
      PHRASES,
      GARBAGE_PHRASES,
      "normal",
      DEFAULT_CONFIG,
      { enableClutchClear: true },
    );
    startPlaying(game);
    const core = game.getCore() as unknown as {
      blocks: Block[];
      danger: boolean;
      resolving: Record<string, unknown>;
    };
    core.blocks = [];
    core.danger = true;
    core.resolving = {
      stage: "falling",
      stageMsLeft: 0,
      chainDepth: 5,
      clearingBlocks: [],
      largestGroupSize: 0,
      cause: "auto",
      fromBurst: false,
      coloredCleared: 0,
      garbageDestroyed: 0,
      maxGroupSize: 0,
      startedInDanger: true,
    };
    const events = game.advance(100);
    expect(events.filter((event) => event.type === "clutchClear")).toHaveLength(1);
    expect(game.getSummary().clutchClearCount).toBe(1);
    expect(game.advance(100).some((event) => event.type === "clutchClear")).toBe(false);
  });

  it("CLUTCH CLEARを有効化していないモードでは発火しない", () => {
    const game = newGame("clutch-disabled");
    startPlaying(game);
    const core = game.getCore() as unknown as {
      blocks: Block[];
      danger: boolean;
      resolving: Record<string, unknown>;
    };
    core.blocks = [];
    core.danger = true;
    core.resolving = {
      stage: "falling",
      stageMsLeft: 0,
      chainDepth: 5,
      clearingBlocks: [],
      largestGroupSize: 0,
      cause: "auto",
      fromBurst: false,
      coloredCleared: 0,
      garbageDestroyed: 0,
      maxGroupSize: 0,
      startedInDanger: true,
    };
    expect(game.advance(100).some((event) => event.type === "clutchClear")).toBe(false);
    expect(game.getSummary().clutchClearCount).toBe(0);
  });
});
