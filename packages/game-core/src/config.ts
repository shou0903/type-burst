import type { PhraseTier } from "@type-burst/phrase-content";
import type { CpuDifficulty, SurvivalDifficulty } from "./types";

/**
 * 行上昇の設定。経過時間とともに加速する。
 *
 * D-149: 間隔を「一定のms」ではなく「一定の割合」で縮める。
 * 一定のmsずつ縮めると、残りが短いほど同じ幅の重みが増え、終盤に速さが跳ね上がる
 * (旧設定は1分ごとの速さの伸びが 17%→20%→25%→33%→49%→95% と膨らみ、
 * 打つ速さに関係なく400秒前後で全員が終わる壁になっていた)。
 * 割合をそろえると、最初から最後まで同じ調子で速くなって感じられる。
 */
export interface RiseConfig {
  startIntervalMs: number;
  minIntervalMs: number;
  /** 経過1分ごとに速さ(1分あたりの段数)を何倍にするか */
  speedPerMinute: number;
  warningMs: number;
  /**
   * 盤面がすいている間だけ速さを上乗せし、積もってきたら元へ戻す(D-150)。
   * 次の段だけを急に早めると間隔がばらついて見えるため、少しずつ変える。
   * 上乗せは「何ms先の速さで落とすか」で表す。maxLeadMs が0なら使わない。
   */
  lead: {
    /** 残りブロックがこの数以下なら上乗せを増やす */
    sparseBlocks: number;
    /** 残りブロックがこの数を超えたら上乗せを減らす */
    crowdedBlocks: number;
    /** 経過1msあたりに増やす量・減らす量(ms) */
    gain: number;
    decay: number;
    maxLeadMs: number;
  };
}

export interface CpuProfile {
  /** 1分あたりの打鍵数 */
  kpm: number;
  /** 1キーごとのミス率 */
  errorRate: number;
  /** 文章完成後の思考時間(ms) */
  thinkMsMin: number;
  thinkMsMax: number;
  /** ゲージ満タンから発動までの遅延 */
  burstDelayMs: number;
}

/**
 * サバイバル難易度ごとの設定(D-032, D-033, D-039, D-040, D-041, D-042, D-044)。
 *
 * 行上昇の速さ(RiseConfig)は難易度に関わらず全員共通にする(ユーザーからの
 * 明確な指示: 「降ってくる時間はどれも同じで」)。これを難易度ごとに変えてしまうと、
 * 易しい難易度では行上昇が十分遅く「積み上がらないまま無限に生存してスコアを
 * 稼げる」状態になってしまう(D-032で実際に発生した問題)。
 *
 * 難易度は1ブロックあたりに要求される文章の長さ(tierRatio)だけで変える。
 * D-033で一度この方式にしたが、easyのtierRatioがまだ標準/長文を一定割合含んで
 * いたため「初級でも文章が長すぎて時間が足りない」という指摘を受けた(D-039)。
 * D-039でeasyをほぼ全てshort tierの文章のみに寄せたが、shortでも「文」である
 * 以上5〜7モーラはあり、ユーザーから「寿司打を参考にしてほしい、3〜4文字くらいの
 * もっと短い単語」という指摘を受けた(D-040)。そこで文単位ではなく単語単位の
 * 新tier「micro」(2〜4モーラ、名詞1語)を新設し、easyはmicroが中心になるようにした。
 *
 * D-041: easyがmicro中心になった結果、行上昇の最終的な最短間隔(floor)が
 * 緩すぎて「初級だと一生できてしまう(実質無限に生存できる)」問題が発生した。
 * 難易度間で共通の`survivalRise`のfloorを大きく引き下げることで対応した
 * (floorは全難易度共通のパラメータなので、これを調整してもユーザーが指定した
 * 「難易度間で行上昇速度を変えない」制約には抵触しない)。
 *
 * D-059: D-041のfloor(1200ms)でもまだ緩く、micro中心のeasyだと頭打ち後の
 * ペースを事実上いつまでも捌けてしまうと判明した。「一定値で頭打ちする」
 * 設計自体をやめ、floorを技術的な下限(50ms)まで引き下げることで、
 * 頭打ち後も実質的には誰にも捌けないペースまで際限なく加速するようにした。
 *
 * ランキングはD-041で難易度別に分離したため、scoreMultiplierによる
 * スコア補正(D-032)は不要になり廃止した。
 *
 * D-042: 「もっと単語を追加してほしい」「初級・中級・上級の差をもっと明確に」
 * との要望を受け、phrase-content全体の語彙数を大幅に拡充(85件→141件)し、
 * かつ各難易度が主に使うtierの範囲がなるべく重ならないよう再設計した。
 * 以前はnormal(standard 65%)とhard(standard 45%)がどちらも同じstandard
 * プールに大きく依存しており、体感差が薄れていた。新設計ではeasy=単語主体
 * (micro+short)、normal=短文〜標準文主体(short+standard中心)、
 * hard=標準文〜長文主体(standardは控えめ、long中心)と、主要な語彙帯を
 * ずらすことで三段階の違いをより明確にした。
 *
 * D-044: D-042の比率で実際に触ったユーザーから「初級はいい感じ。中級はちょっと
 * 難しいから、もう少し平均文字数を落として、今の中級と上級の間くらいが上級に
 * ちょうどいい」とのフィードバックを受けた。easyはそのまま維持し、normalは
 * shortの比率を増やして平均的な文章の長さをやや短く、hardはlongの比率を下げ
 * standardの比率を上げることで、旧normalと旧hardの中間程度の長さになるよう
 * 調整した。
 */
export interface SurvivalDifficultyProfile {
  tierRatio: Record<PhraseTier, number>;
}

/** 全チューニング値。ハードコード禁止(設計書 §32) */
export interface GameConfig {
  columns: number;
  visibleRows: number;
  /** 0-indexed。この行以上にブロックがあると危険状態 */
  dangerRow: number;
  initialRows: number;
  countdownMs: number;
  tierRatio: Record<PhraseTier, number>;
  survivalDifficulty: Record<SurvivalDifficulty, SurvivalDifficultyProfile>;
  /** 行上昇の速さ。サバイバルは難易度に関わらずこの1種類のみを使う(D-033, D-039) */
  survivalRise: RiseConfig;
  duelRise: RiseConfig;
  chain: {
    directClearMin: number;
    autoClearMin: number;
    stepMs: number;
    fallMs: number;
    hitStopMs: number;
    maxSteps: number;
    /** この連鎖数以上になったら「大連鎖スローモー」として拡張ヒットストップを入れる(D-051) */
    bigChainDepth: number;
    /** bigChainDepth到達時点の拡張ヒットストップ(ms)。基準値、深さに応じてさらに伸びる */
    bigChainHitStopMs: number;
    /** bigChainDepthを1超えるごとに拡張ヒットストップへ加算する量(ms) */
    bigChainHitStopStepMs: number;
    /** 拡張ヒットストップの上限(ms)。無限に伸びて間延びしないための天井 */
    bigChainHitStopMaxMs: number;
    /** 危険状態から脱出したと判定する最低連鎖数 */
    clutchClearMinDepth: number;
  };
  special: {
    /** 新規行の1マスごとの出現率(1行に最大1個) */
    bombChance: number;
    prismChance: number;
    /** TYPE BURST が吹き飛ばす下からの行数 */
    burstRows: number;
    /** オーバードライブ時のPOWER到達ゲージ */
    burstPowerGauge: number;
    /** オーバードライブ時のMAX到達ゲージ */
    burstMaxGauge: number;
    /** POWER BURSTが吹き飛ばす下からの行数 */
    burstPowerRows: number;
    /** MAX BURSTが吹き飛ばす下からの行数 */
    burstMaxRows: number;
    gaugeMax: number;
    gaugePerBlock: number;
    gaugePerChainDepth: number;
    gaugePerPerfect: number;
    burstBaseScore: number;
    /** 全消しボーナス */
    allClearBonus: number;
    allClearGauge: number;
  };
  survivalLevel: {
    /** レベルアップ間隔 */
    intervalMs: number;
    /** レベルアップごとのボーナス点(レベル×この値) */
    bonusPerLevel: number;
  };
  garbage: {
    /** 着弾予告時間 */
    dropDelayMs: number;
    /** 1回の着弾上限 */
    landCapPerDrop: number;
  };
  attack: {
    chainBonus: readonly number[];
    garbageDestroyedWeight: number;
    simultaneousBaseline: number;
    perfectStreakThreshold: number;
    perfectBonus: number;
    garbageDivisor: number;
    sendCap: number;
  };
  score: {
    perCorrectKey: number;
    perColoredBlock: number;
    perGarbageBlock: number;
    perSpecialBlock: number;
    chainSquareWeight: number;
    perPerfectPhrase: number;
  };
  /** フィーバータイム(D-052): 大連鎖を達成すると一定時間スコア倍率がかかる */
  fever: {
    /** この連鎖数以上でフィーバー開始・延長 */
    triggerChainDepth: number;
    /** フィーバー継続時間(ms)。発動のたびにこの値へリセットされる(延長方式) */
    durationMs: number;
    /** フィーバー中のスコア倍率 */
    scoreMultiplier: number;
  };
  cpu: Record<CpuDifficulty, CpuProfile>;
}

export const DEFAULT_CONFIG: GameConfig = {
  columns: 6,
  visibleRows: 10,
  dangerRow: 8,
  initialRows: 6,
  countdownMs: 3_000,
  tierRatio: { micro: 0, short: 0.2, standard: 0.65, long: 0.15 },
  survivalDifficulty: {
    easy: {
      tierRatio: { micro: 0.8, short: 0.2, standard: 0, long: 0 },
    },
    normal: {
      // 中級は短単語を明確に主役にし、上級との差を広げる(D-066)。
      tierRatio: { micro: 0.45, short: 0.5, standard: 0.05, long: 0 },
    },
    hard: {
      // 旧中級と旧上級の中間より少し上級寄り。
      tierRatio: { micro: 0, short: 0.1, standard: 0.65, long: 0.25 },
    },
    god: {
      // 神級は最長グループだけを出題する。
      tierRatio: { micro: 0, short: 0, standard: 0, long: 1 },
    },
  },
  survivalRise: {
    startIntervalMs: 5_000,
    // D-041で2400ms→1200msへ引き下げたが、micro中心のeasyだと1200msでも
    // 頭打ち後は事実上無限に生存できてしまうと判明した(D-059)。
    // 「一定値で頭打ちする」設計そのものをやめ、技術的な下限(0除算・
    // ビジー無限ループ防止のためだけの値)まで際限なく加速し続けるようにした。
    // 難易度間で共通の値のままなので「行上昇速度は難易度に関わらず同じ」制約は維持される。
    minIntervalMs: 50,
    // D-149: 1分ごとに同じ割合で速くする。上限は置かないので、いつかは必ず終わる(D-041, D-059)。
    speedPerMinute: 1.16,
    warningMs: 900,
    lead: { sparseBlocks: 15, crowdedBlocks: 18, gain: 16, decay: 16, maxLeadMs: 360_000 },
  },
  duelRise: {
    startIntervalMs: 6_000,
    minIntervalMs: 3_200,
    speedPerMinute: 1.22,
    warningMs: 1_500,
    lead: { sparseBlocks: 0, crowdedBlocks: 0, gain: 0, decay: 0, maxLeadMs: 0 },
  },
  chain: {
    directClearMin: 3,
    autoClearMin: 4,
    stepMs: 150,
    fallMs: 120,
    // 打ち終えてから弾けるまでの間。長いと音と絵が指から遅れて感じる(D-149で70→30)。
    hitStopMs: 30,
    maxSteps: 32,
    // 大連鎖スローモー(D-051): 5連鎖以上でヒットストップを伸ばし「魅せる」間を作る。
    // 深さに応じて40msずつ伸び、最大500msで頭打ちにして間延びを防ぐ。
    bigChainDepth: 5,
    bigChainHitStopMs: 260,
    bigChainHitStopStepMs: 40,
    bigChainHitStopMaxMs: 500,
    clutchClearMinDepth: 5,
  },
  special: {
    bombChance: 0.07,
    prismChance: 0.035,
    burstRows: 3,
    burstPowerGauge: 125,
    burstMaxGauge: 150,
    burstPowerRows: 4,
    burstMaxRows: 5,
    gaugeMax: 100,
    gaugePerBlock: 3,
    gaugePerChainDepth: 7,
    gaugePerPerfect: 6,
    burstBaseScore: 1_000,
    allClearBonus: 5_000,
    allClearGauge: 50,
  },
  survivalLevel: {
    intervalMs: 30_000,
    bonusPerLevel: 300,
  },
  garbage: {
    dropDelayMs: 1_500,
    landCapPerDrop: 18,
  },
  attack: {
    chainBonus: [0, 0, 2, 5, 9, 14, 20, 27, 35, 44],
    garbageDestroyedWeight: 0.5,
    simultaneousBaseline: 3,
    perfectStreakThreshold: 5,
    perfectBonus: 2,
    garbageDivisor: 4,
    sendCap: 18,
  },
  score: {
    perCorrectKey: 10,
    perColoredBlock: 100,
    perGarbageBlock: 120,
    perSpecialBlock: 150,
    chainSquareWeight: 500,
    perPerfectPhrase: 150,
  },
  // フィーバータイム(D-052): 6連鎖以上を達成すると8秒間スコア2倍。
  // 継続中に再度6連鎖以上を出すと8秒にリセットされ延長される。
  fever: {
    triggerChainDepth: 6,
    durationMs: 8_000,
    scoreMultiplier: 2,
  },
  cpu: {
    easy: { kpm: 120, errorRate: 0.13, thinkMsMin: 1000, thinkMsMax: 1800, burstDelayMs: 4000 },
    normal: { kpm: 220, errorRate: 0.07, thinkMsMin: 550, thinkMsMax: 1100, burstDelayMs: 2500 },
    hard: { kpm: 360, errorRate: 0.035, thinkMsMin: 260, thinkMsMax: 620, burstDelayMs: 1200 },
  },
};
