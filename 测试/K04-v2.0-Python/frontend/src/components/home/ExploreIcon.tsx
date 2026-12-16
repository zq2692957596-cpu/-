/**
 * 「探索未知」标题前的金色灯泡图形。
 *
 * 造型取自参考图：描边灯体（灯泡圆弧 + 颈线）、中心实心四角星、
 * 右上三条圆头光线、底部两道横向底座。整体为单色描边/填充，
 * 背景透明，按 44px 渲染。
 */

/** 金黄主色，与参考图取色一致（#FDC134）。 */
const GOLD = '#FDC134'

/** 灯体与光线：描边，圆形端点。 */
const STROKE = 13

export default function ExploreIcon({ size = 44 }: { size?: number }) {
  return <svg
    className="explore-icon"
    width={size}
    height={size}
    viewBox="0 0 100 100"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    role="img"
    aria-label="探索未知"
  >
    {/* 灯体：左侧圆弧自颈线起绕过顶部到右侧颈线 */}
    <path
      d="M31 79 C22 71 17 61 17 49 C17 32 30 18 47 18 C64 18 77 32 77 49 C77 61 72 71 63 79"
      stroke={GOLD}
      strokeWidth={STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    {/* 左侧颈线向下收口 */}
    <path
      d="M31 79 L33 88"
      stroke={GOLD}
      strokeWidth={STROKE}
      strokeLinecap="round"
    />
    {/* 右侧颈线向下收口 */}
    <path
      d="M63 79 L61 88"
      stroke={GOLD}
      strokeWidth={STROKE}
      strokeLinecap="round"
    />
    {/* 底座：两道横向圆角横杠 */}
    <path d="M26 90 H69" stroke={GOLD} strokeWidth={STROKE} strokeLinecap="round" />
    <path d="M37 99 H58" stroke={GOLD} strokeWidth={STROKE} strokeLinecap="round" />

    {/* 中心四角星：实心，四尖内凹 */}
    <path
      d="M47 33 C49 41 53 45 61 47 C53 49 49 53 47 61 C45 53 41 49 33 47 C41 45 45 41 47 33 Z"
      fill={GOLD}
    />

    {/* 右上三条光线 */}
    <path d="M86 20 L92 11" stroke={GOLD} strokeWidth={STROKE} strokeLinecap="round" />
    <path d="M95 34 L103 29" stroke={GOLD} strokeWidth={STROKE} strokeLinecap="round" />
    <path d="M95 54 L104 56" stroke={GOLD} strokeWidth={STROKE} strokeLinecap="round" />
  </svg>
}
