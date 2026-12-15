import { useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';
import type { AggregatedHolding, BaseCurrency, Holding } from '../types';
import { formatExactMoney, formatPercent } from '../lib/portfolio';

interface CioInvestmentAdvisorCardProps {
  holdings: Holding[];
  aggregated: AggregatedHolding[];
  totalValue: number;
  baseCurrency: BaseCurrency;
  isOwnerUnlocked?: boolean;
  quoteUpdatedAt?: string | null;
}

const BUFFETT_SAMPLE_HOLDINGS_REVIEW = [
  {
    name: '苹果',
    ticker: 'AAPL · 美股',
    layer: '核心仓',
    weight: '26.0%',
    statusText: '长线压舱石 · 持续分红回购',
    action: '核心底仓卧倒，高估值期从容减持兑现',
    commentary:
      '伯克希尔第一大重仓股，拥有无可撼动的消费电子与全球闭环生态护城河。巴菲特在年内锁定部分利润增厚现金储备，但依然将苹果视为最核心的消费特许企业。',
  },
  {
    name: '美国运通',
    ticker: 'AXP · 美股',
    layer: '核心仓',
    weight: '20.6%',
    statusText: '浮盈数十倍 · 30年复利传奇',
    action: '长线坚定持有，享受网络效应红利',
    commentary:
      '高端持卡人净利息与年费收入韧性极高，全球高净值商旅支付闭环构筑了无法撼动的网络效应，是典型不受短期宏观周期侵蚀的长期现金奶牛。',
  },
  {
    name: '可口可乐',
    ticker: 'KO · 美股',
    layer: '核心仓',
    weight: '13.6%',
    statusText: '永续分红机器 · 跨世纪抗通胀',
    action: '永久持有，稳定享受现金股息',
    commentary:
      '自 1988 年建仓以来持股超 35 年，每年收到的现金股息早已数倍超越初始投资本金，是价值投资护城河与抗通胀资产的教科书级典范。',
  },
  {
    name: '西方石油 / 雪佛龙',
    ticker: 'OXY / CVX · 美股',
    layer: '防守仓',
    weight: '14.5%',
    statusText: '传统能源压舱石 · 高自由现金流',
    action: '战略能源对冲，逢低估值区间增配',
    commentary:
      '巴菲特近年来持续逆周期增持的传统能源资产，拥有极佳的资产回报率与自由现金流分红，作为全球通胀波动与地缘动荡的长期战略对冲。',
  },
];

export function CioInvestmentAdvisorCard({
  aggregated,
  totalValue,
  baseCurrency,
  isOwnerUnlocked = false,
  quoteUpdatedAt,
}: CioInvestmentAdvisorCardProps) {
  // Compute Layer allocations
  const metrics = useMemo(() => {
    let defVal = 0;
    let coreVal = 0;
    let satVal = 0;
    let cashVal = 0;

    for (const item of aggregated) {
      if (item.layer === 'Defensive') defVal += item.marketValueBase;
      else if (item.layer === 'Core') coreVal += item.marketValueBase;
      else if (item.layer === 'Satellite') satVal += item.marketValueBase;
      else if (item.layer === 'Cash') cashVal += item.marketValueBase;
    }

    const defWeight = totalValue > 0 ? defVal / totalValue : 0;
    const coreWeight = totalValue > 0 ? coreVal / totalValue : 0;
    const satWeight = totalValue > 0 ? satVal / totalValue : 0;
    const cashWeight = totalValue > 0 ? cashVal / totalValue : 0;

    return {
      defVal,
      defWeight,
      coreVal,
      coreWeight,
      satVal,
      satWeight,
      cashVal,
      cashWeight,
    };
  }, [aggregated, totalValue]);

  const latestDateInfo = useMemo(() => {
    let d = new Date();
    if (quoteUpdatedAt) {
      const parsed = new Date(quoteUpdatedAt);
      if (!isNaN(parsed.getTime())) {
        d = parsed;
      }
    }
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return {
      monthKey: `${year}-${month}`,
      dateFormatted: `${year}-${month}-${day}`,
      displayFull: `${year}年${Number(month)}月${Number(day)}日`,
      monthNum: Number(month),
    };
  }, [quoteUpdatedAt]);

  const nextMonthNum = latestDateInfo.monthNum === 12 ? 1 : latestDateInfo.monthNum + 1;

  const activeHoldingsReview = BUFFETT_SAMPLE_HOLDINGS_REVIEW;
  const titleText = `${latestDateInfo.monthNum} 月底复盘 · 伯克希尔 (巴菲特) 示范组合深度诊断`;
  const summaryText = `这份示例中，核心仓占 ${formatPercent(metrics.coreWeight, 0)}，卫星仓占 ${formatPercent(metrics.satWeight, 0)}。13F 披露只覆盖部分持仓，无法据此推算全部现金。打开 Ticker 可以比较同一组合在不同跌幅下的估值。`;

  return (
    <Card className="shadow-xs overflow-hidden">
      {/* 简洁无多余嵌套的 CardHeader：标题 + 10月末总体复盘文字，不套额外灰色卡片 */}
      <CardHeader className="pb-3 border-b border-border/50 space-y-2">
        <CardTitle className="text-base font-semibold text-foreground">
          {titleText}
        </CardTitle>
        <p className="text-sm text-foreground/90 leading-relaxed">
          {summaryText}
        </p>
      </CardHeader>

      <CardContent className="pt-4 space-y-3">
        <h4 className="text-sm font-semibold text-foreground">
          {isOwnerUnlocked ? '重点个股点评与操作建议' : '伯克希尔重仓个股点评与投资哲学'}
        </h4>

        {/* 干净列表形式，每只股票独立分开，无多余嵌套，无 emoji */}
        <div className="rounded-xl border border-border divide-y divide-border/60 bg-card overflow-hidden">
          {activeHoldingsReview.map((item) => (
            <div key={item.name} className="p-3.5 space-y-1.5 hover:bg-muted/20 transition-colors">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold text-sm text-foreground">{item.name}</span>
                  <span className="text-xs text-muted-foreground font-mono">{item.ticker}</span>
                  <span className="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground font-mono">
                    {item.layer} · {item.weight}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium bg-primary/10 text-primary px-2 py-0.5 rounded">
                    {item.action}
                  </span>
                  <span className="text-xs text-muted-foreground font-mono">
                    {item.statusText}
                  </span>
                </div>
              </div>

              <p className="text-xs text-muted-foreground leading-relaxed pt-0.5">
                {item.commentary}
              </p>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
