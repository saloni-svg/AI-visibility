import { Document, G, Page, Path, Rect, Svg, Text, View } from "@react-pdf/renderer";
import type { AdsReport, AiReport, GmbReport, GscReport, MetaReport, RanksReport, RecsReport, ReportKind, WebReport } from "../monthly-report";
import { monthName } from "../monthly-report";
import type { LeadsReport } from "../lead-sources";
import { itemKey, pageId, sectionHidden, type PageItems, type ReportEdits } from "../report-edits";
import { clean, Donut, Legend, LineChart } from "./kit"; // kit also registers the Inter font

// Monthly client reports, laid out like the agency's report formats: a dark cover with a
// curved ribbon, then one page per section with a grey title bar, centred section titles,
// "this month vs last month" figures, charts and tables with coloured header rows.

const INK = "#11182A", TEXT = "#3B3F4A", MUTED = "#7A8090", PREV = "#3A9AD9", UP = "#4CAF50", DOWN = "#D9534F", LINE = "#E6E6EC";
const THEME: Record<ReportKind, { accent: string; head: string; zebra: string; title: [string, string]; cover: string }> = {
  ads: { accent: "#FF3B30", head: "#04AE96", zebra: "#E5F7F1", title: ["Google Ads", "Report"], cover: "#FF3B30" },
  web: { accent: "#2B7BF2", head: "#FF9900", zebra: "#FBE5CF", title: ["Website Traffic", "Report"], cover: "#2B7BF2" },
  gsc: { accent: "#22B07D", head: "#3D5AFE", zebra: "#E8ECFF", title: ["Search Console", "Report"], cover: "#22B07D" },
  gmb: { accent: "#4285F4", head: "#4285F4", zebra: "#E8F0FE", title: ["Google Business", "Profile Report"], cover: "#4285F4" },
  meta: { accent: "#0866FF", head: "#0866FF", zebra: "#E7F0FF", title: ["Meta Ads", "Report"], cover: "#0866FF" },
  leads: { accent: "#E8590C", head: "#E8590C", zebra: "#FFF0E6", title: ["Lead Analysis", "Report"], cover: "#E8590C" },
  ranks: { accent: "#8E44AD", head: "#6C3FC4", zebra: "#F1EBFB", title: ["Keyword Rank", "Report"], cover: "#9B59FF" },
  recs: { accent: "#FF6B2C", head: "#15171C", zebra: "#F3F1EC", title: ["Observations &", "Recommendations"], cover: "#FF6B2C" },
  ai: { accent: "#FF6B2C", head: "#4C5BD4", zebra: "#ECEEFB", title: ["AI Insights", "Report"], cover: "#4C5BD4" },
};

const fmt = (v: number, d = 0) => v.toLocaleString("en-GB", { minimumFractionDigits: d, maximumFractionDigits: d });
const money = (v: number, cur: string) => `${cur ? `${cur} ` : ""}${fmt(v, 2)}`;
const ratio = (a: number, b: number) => (b ? a / b : 0);
const dur = (s: number) => { const t = Math.round(s); return `${String(Math.floor(t / 3600)).padStart(2, "0")}:${String(Math.floor((t % 3600) / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };
const shortDay = (iso: string) => `${Number(iso.slice(8, 10))}. ${new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" })}`;

// Parts of the page being drawn that were left out in Edit report (figures, charts/tables,
// columns, rows). React draws a page and everything on it before the next page, in one go, so
// SectionPage sets this and the parts inside it read it. (Route handlers can't use React context.)
type HideFn = (kind: keyof PageItems, name: string) => boolean;
const NONE: HideFn = () => false;
let pageHide: HideFn = NONE;
const useHide = () => pageHide;
function Part({ name, children }: { name: string; children: React.ReactNode }) {
  return useHide()("p", name) ? null : <>{children}</>;
}

// ---------- Frame ----------

function Cover({ client, month }: { client: string; month: string }) {
  const t = { cover: "#FF6B2C", title: ["Monthly", "Marketing Report"] };
  return (
    <Page size="A4" style={{ backgroundColor: INK, fontFamily: "Inter", padding: 0 }}>
      <View style={{ position: "absolute", top: 70, left: 50 }}>
        <Text style={{ fontSize: 40, fontWeight: 700, color: t.cover, letterSpacing: -1 }}>{t.title[0]}</Text>
        <Text style={{ fontSize: 34, fontWeight: 400, color: "#FFFFFF", letterSpacing: -1, marginTop: 2 }}>{t.title[1]}</Text>
        <Text style={{ fontSize: 14, color: "#C9CEDA", marginTop: 24 }}>{clean(client)}</Text>
        <Text style={{ fontSize: 11, color: "#8D94A6", marginTop: 4 }}>{monthName(month)}</Text>
      </View>
      <Svg width={595} height={780} style={{ position: "absolute", top: 0, left: 0 }}>
        <Path d="M -10 520 C 140 560, 230 650, 300 640 C 360 630, 345 300, 380 210 C 420 120, 520 140, 610 210" stroke={t.cover} strokeWidth={44} fill="none" />
        <Path d="M -10 470 C 140 510, 230 600, 300 590 C 360 580, 360 270, 410 200 C 450 150, 530 170, 610 240" stroke="#FFFFFF" strokeWidth={4} fill="none" />
      </Svg>
      <View style={{ position: "absolute", bottom: 46, right: 50, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <MarkTile size={26} />
        <View>
          <Text style={{ fontSize: 14, fontWeight: 700, color: "#FFFFFF" }}>RyzeIQ</Text>
          <Text style={{ fontSize: 7.5, color: "#C9CEDA" }}>by DigitalRYZE · portal.digitalryze.com</Text>
        </View>
      </View>
    </Page>
  );
}

function MarkTile({ size = 22 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32">
      <Rect x="0" y="0" width="32" height="32" rx="7" fill="#FF6B2C" />
      <Path d="M7 23.5 L12.6 17.6 L16.2 21 L22.5 14.4" stroke="#15171C" strokeWidth={2.8} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M23.6 5.6 C24 7.7 24.7 8.4 26.8 8.8 C24.7 9.2 24 9.9 23.6 12 C23.2 9.9 22.5 9.2 20.4 8.8 C22.5 8.4 23.2 7.7 23.6 5.6 Z" fill="#15171C" />
    </Svg>
  );
}

// One content page: grey bar with the client name, a centred title, then the content.
// `section`: the report section the page belongs to, shown under the client name in the title bar.
// `ed`: the report's edits for this section: the page is left out if hidden, and a note added to
// it shows at the bottom.
type Ed = { kind: ReportKind; edits: ReportEdits | null } | undefined;
function SectionPage({ client, section, title, note, children, light = false, ed }: { client: string; section?: string; title: string; note?: string; children: React.ReactNode; light?: boolean; ed?: Ed }) {
  const id = ed ? pageId(ed.kind, title) : null;
  if (id && ed?.edits?.hidden.includes(id)) return null;
  const comment = id ? ed?.edits?.notes[id] : undefined;
  const hidden = new Set(id ? (ed?.edits?.hidden ?? []).filter((h) => h.startsWith(`${id}#`)) : []);
  pageHide = hidden.size ? (kind, name) => hidden.has(`${id}#${kind}:${itemKey(name)}`) : NONE;
  return (
    <Page size="A4" style={{ fontFamily: "Inter", fontSize: 8.5, color: TEXT, paddingTop: 92, paddingBottom: 52, paddingHorizontal: 14 }} wrap>
      <View fixed style={{ position: "absolute", top: 0, left: 0, right: 0, height: 62, backgroundColor: light ? "#D9D9D9" : "#444444", flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 18 }}>
        <View>
          <Text style={{ fontSize: 17, fontWeight: 600, color: light ? "#444444" : "#FFFFFF" }}>{clean(client)}</Text>
          {section ? <Text style={{ fontSize: 8.5, color: light ? "#777" : "#CCCCCC", marginTop: 2 }}>{section}</Text> : null}
        </View>
        <MarkTile size={26} />
      </View>
      <View fixed style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 34, backgroundColor: light ? "#D9D9D9" : "#444444" }} />
      <Text style={{ fontSize: 15, fontWeight: 600, color: "#333333", textAlign: "center", marginBottom: note ? 8 : 16 }}>{title}</Text>
      {note ? <Text style={{ fontSize: 8.5, color: MUTED, marginBottom: 14, marginHorizontal: 4 }}>{note}</Text> : null}
      {children}
      {comment ? (
        <View style={{ marginTop: 16, marginHorizontal: 8, padding: 12, borderRadius: 8, backgroundColor: "#FFF6E8", borderLeftWidth: 4, borderLeftColor: "#FF6B2C" }} wrap={false}>
          <Text style={{ fontSize: 9, fontWeight: 700, color: INK, marginBottom: 3 }}>Note from your account team</Text>
          <Text style={{ fontSize: 9, color: TEXT, lineHeight: 1.5 }}>{clean(comment)}</Text>
        </View>
      ) : null}
    </Page>
  );
}

// "This month" figure with last month's value and the change, like the formats' overview.
type Fig = { label: string; value: string; unit?: string; prefix?: string; prev: string; change: number | null; lowerIsBetter?: boolean; key?: string };
function Figures({ items: all }: { items: Fig[] }) {
  const hide = useHide();
  const items = all.filter((f) => !hide("f", f.key ?? f.label));
  if (!items.length) return null;
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", paddingHorizontal: 14 }}>
      {items.map((f) => {
        const good = f.change == null ? null : f.lowerIsBetter ? f.change < 0 : f.change > 0;
        return (
          <View key={f.label} style={{ width: "33.33%", paddingHorizontal: 14, marginBottom: 22, alignItems: "center" }} wrap={false}>
            <View style={{ flexDirection: "row", alignItems: "flex-start" }}>
              {f.prefix ? <Text style={{ fontSize: 10, fontWeight: 700, color: "#555", marginTop: 4, marginRight: 3 }}>{f.prefix}</Text> : null}
              <Text style={{ fontSize: 26, color: "#4A4A4A" }}>{f.value}</Text>
              {f.unit ? <Text style={{ fontSize: 9, color: "#555", marginTop: 2 }}>{f.unit}</Text> : null}
            </View>
            <View style={{ flexDirection: "row", justifyContent: "space-between", width: "100%", marginTop: 6 }}>
              <Text style={{ fontSize: 8.5, color: PREV }}>{f.prev}</Text>
              {f.change != null ? (Math.abs(f.change) < 0.005
                ? <Text style={{ fontSize: 8.5, color: MUTED }}>no change</Text>
                : <Text style={{ fontSize: 8.5, color: good ? UP : DOWN }}>{f.change > 0 ? "▲" : "▼"} {fmt(f.change, 2)}%</Text>) : null}
            </View>
            <Text style={{ fontSize: 7.5, fontWeight: 700, color: "#333", marginTop: 4, letterSpacing: 0.3 }}>{f.label.toUpperCase()}</Text>
          </View>
        );
      })}
    </View>
  );
}
// One slice's share of the whole, e.g. "69.7%" (shown in the donut legends).
const share = (v: number, all: number[]) => { const t = all.reduce((a, x) => a + x, 0); return t ? `${((v / t) * 100).toFixed(1)}%` : "–"; };
const change = (a: number, b: number) => (b ? ((a - b) / b) * 100 : null);
// A % change in a table: green ▲ when it went up, red ▼ when it went down (reversed for figures
// where lower is better, e.g. cost), grey when unchanged.
function ChangeCell({ v, lowerIsBetter = false }: { v: number | null; lowerIsBetter?: boolean }) {
  if (v == null) return <Text style={{ fontSize: 7.5, textAlign: "center", color: MUTED }}>–</Text>;
  if (Math.abs(v) < 0.005) return <Text style={{ fontSize: 7.5, textAlign: "center", color: MUTED }}>no change</Text>;
  const good = lowerIsBetter ? v < 0 : v > 0;
  return <Text style={{ fontSize: 7.5, textAlign: "center", color: good ? UP : DOWN }}>{v > 0 ? "▲" : "▼"} {fmt(Math.abs(v), 2)}%</Text>;
}

type TCol = { label: string; w: number; align?: "left" | "right" | "center" };
function Grid({ kind, cols: allCols, rows: allRows, empty = "No data for this month." }: { kind: ReportKind; cols: TCol[]; rows: (string | React.ReactNode)[][]; empty?: string }) {
  const t = THEME[kind];
  // Columns and rows left out in Edit report; the other columns share the freed width.
  const hide = useHide();
  const keep = allCols.map((c, i) => i === 0 || !c.label || !hide("c", c.label));
  const total = allCols.reduce((s, c, i) => s + (keep[i] ? c.w : 0), 0) || 100;
  const cols = allCols.filter((_, i) => keep[i]).map((c) => ({ ...c, w: (c.w * 100) / total }));
  const rows = allRows.filter((r) => typeof r[0] !== "string" || !hide("r", r[0])).map((r) => r.filter((_, i) => keep[i]));
  if (!rows.length) return <Text style={{ color: MUTED, textAlign: "center", marginVertical: 12 }}>{empty}</Text>;
  return (
    <View style={{ marginHorizontal: 0 }}>
      <View style={{ flexDirection: "row", backgroundColor: t.head, paddingVertical: 9, paddingHorizontal: 6 }} fixed>
        {cols.map((c, i) => <Text key={i} style={{ width: `${c.w}%`, fontSize: 7.5, fontWeight: 700, color: "#FFFFFF", textAlign: c.align ?? (i ? "center" : "left") }}>{c.label}</Text>)}
      </View>
      {rows.map((r, ri) => (
        <View key={ri} style={{ flexDirection: "row", backgroundColor: ri % 2 ? t.zebra : "#FFFFFF", paddingVertical: 7, paddingHorizontal: 6, alignItems: "center" }} wrap={false}>
          {r.map((c, i) => (
            <View key={i} style={{ width: `${cols[i].w}%` }}>
              {typeof c === "string" ? <Text style={{ fontSize: 7.5, color: i ? TEXT : "#333", fontWeight: i ? 400 : 600, textAlign: cols[i].align ?? (i ? "center" : "left") }}>{clean(c)}</Text> : c}
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

// Grouped bars: this month vs last month for a few names.
function PairBars({ items, color, prevColor = "#8E44AD", height = 160 }: { items: { label: string; cur: number; prev: number }[]; color: string; prevColor?: string; height?: number }) {
  const W = 560, left = 34, bottom = 20, max = Math.max(1, ...items.flatMap((i) => [i.cur, i.prev]));
  const step = (W - left) / Math.max(1, items.length), bw = Math.min(26, step / 4);
  const y = (v: number) => (height - bottom) - (v / max) * (height - bottom - 8);
  return (
    <View style={{ alignItems: "center" }}>
      <Legend items={[{ label: "Sessions", color }, { label: "Past Sessions", color: prevColor }]} />
      <Svg width={W} height={height}>
        <Path d={`M ${left} ${height - bottom} L ${W} ${height - bottom}`} stroke="#C8CCD8" strokeWidth={1} />
        {items.map((it, i) => {
          const cx = left + step * i + step / 2;
          return (
            <G key={i}>
              <Rect x={cx - bw - 2} y={y(it.cur)} width={bw} height={(height - bottom) - y(it.cur)} fill={color} />
              <Rect x={cx + 2} y={y(it.prev)} width={bw} height={(height - bottom) - y(it.prev)} fill={prevColor} />
              <Text x={cx} y={height - 6} textAnchor="middle" style={{ fontSize: 7, fill: MUTED }}>{clean(it.label).slice(0, 22)}</Text>
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

// Current month vs previous month by day of month (the formats' "Past …" line).
function MonthLines({ cur, prev, label, color, prevColor = "#C39BD3" }: { cur: { date: string; v: number }[]; prev: { date: string; v: number }[]; label: string; color: string; prevColor?: string }) {
  if (cur.length < 2) return <Text style={{ color: MUTED, textAlign: "center" }}>Not enough daily data.</Text>;
  const len = Math.max(cur.length, prev.length);
  return (
    <View style={{ paddingHorizontal: 10 }}>
      <LineChart labels={cur.map((d) => shortDay(d.date)).concat(Array(Math.max(0, len - cur.length)).fill(""))} height={190}
        series={[{ name: label, color, values: Array.from({ length: len }, (_, i) => cur[i]?.v ?? null) },
          { name: `Past ${label}`, color: prevColor, values: Array.from({ length: len }, (_, i) => prev[i]?.v ?? null) }]} />
    </View>
  );
}

const ACRONYMS: [string, string, string][] = [
  ["SEO", "Search Engine Optimisation", "Improving the quality and quantity of traffic to a website from search engines"],
  ["PPC", "Pay Per Click", "An advertising model where you pay per click instead of per impression"],
  ["CVR", "Conversion Rate", "The percentage of clicks that turned into conversions (a sale, lead, form, call or other goal)"],
  ["CPC", "Cost Per Click", "The average cost of a single click"],
  ["CTR", "Click-through Rate", "The percentage of people who saw the ad or result and clicked it"],
  ["CPM", "Cost Per Thousand Impressions", "The average cost for the ad to be shown 1,000 times"],
  ["SERPs", "Search Engine Results Pages", "The pages Google and other search engines show for a search"],
  ["SEM", "Search Engine Marketing", "All marketing aimed at getting traffic from search engines"],
];
// Reference values from the agency's report format (search vs display, all industries, GBP).
const INDUSTRY = { cpc: [2.43, 0.25], ctr: [4.6, 0.46], cvr: [4.76, 1.07] };

function Acronyms({ kind }: { kind: ReportKind }) {
  return <Grid kind={kind} cols={[{ label: "Acronym", w: 12 }, { label: "Full Phrase", w: 28, align: "left" }, { label: "What it means", w: 60, align: "left" }]} rows={ACRONYMS.map((a) => [...a])} />;
}

// ---------- Google Ads ----------
function AdsDoc({ r, client, section, ed }: { r: AdsReport; client: string; section?: string; ed?: Ed }) {
  const c = r.totals.cur, p = r.totals.prev, cur = r.currency;
  const ctr = (t: typeof c) => ratio(t.clicks, t.impressions) * 100, cpc = (t: typeof c) => ratio(t.cost, t.clicks), cvr = (t: typeof c) => ratio(t.conversions, t.clicks) * 100;
  const pal = ["#0E7FA1", "#4AAED6", "#1BBF9A", "#F2C40F", "#8E44AD", "#E67E22"];
  return (
    <>
      <SectionPage ed={ed} client={client} section={section} title="Account Performance Overview">
        <Figures items={[
          { label: "Impressions", value: fmt(c.impressions), prev: fmt(p.impressions), change: change(c.impressions, p.impressions) },
          { label: "Clicks", value: fmt(c.clicks), prev: fmt(p.clicks), change: change(c.clicks, p.clicks) },
          { label: "CTR (%)", value: fmt(ctr(c), 2), unit: "%", prev: `${fmt(ctr(p), 2)}%`, change: change(ctr(c), ctr(p)) },
          { label: "Cost", value: fmt(c.cost, 2), prefix: cur, prev: money(p.cost, cur), change: change(c.cost, p.cost), lowerIsBetter: true },
          { label: "Average CPC", value: fmt(cpc(c), 2), prefix: cur, prev: money(cpc(p), cur), change: change(cpc(c), cpc(p)), lowerIsBetter: true },
          { label: "Conversions", value: fmt(c.conversions, 2), prev: fmt(p.conversions, 2), change: change(c.conversions, p.conversions) },
          { label: "Conv. rate", value: fmt(cvr(c), 2), unit: "%", prev: `${fmt(cvr(p), 2)}%`, change: change(cvr(c), cvr(p)) },
          { label: "Phone calls", value: fmt(c.calls), prev: fmt(p.calls), change: change(c.calls, p.calls) },
        ]} />
        <Part name="Click Performance chart"><Text style={{ fontSize: 13, fontWeight: 600, color: "#333", textAlign: "center", marginVertical: 10 }}>Click Performance</Text>
        <MonthLines label="Clicks" color="#04AE96" cur={r.daily.cur.map((d) => ({ date: d.date, v: d.clicks }))} prev={r.daily.prev.map((d) => ({ date: d.date, v: d.clicks }))} /></Part>
        <Part name="Month totals table"><View style={{ marginTop: 14 }}>
          <Grid kind="ads" cols={[{ label: "", w: 13 }, { label: "Clicks", w: 10 }, { label: "CTR (%)", w: 11 }, { label: `Average CPC (${cur})`, w: 17 }, { label: "Impressions", w: 13 }, { label: `Average CPM (${cur})`, w: 15 }, { label: `Cost (${cur})`, w: 11 }, { label: "Conversions", w: 10 }]}
            rows={[[monthName(r.month), fmt(c.clicks), fmt(ctr(c), 2), fmt(cpc(c), 2), fmt(c.impressions), fmt(ratio(c.cost, c.impressions) * 1000, 2), fmt(c.cost, 2), fmt(c.conversions, 2)]]} />
        </View></Part>
      </SectionPage>

      <SectionPage ed={ed} client={client} section={section} title="Network Performance">
        <Part name="Chart"><View style={{ alignItems: "center", marginBottom: 14 }}>
          <Donut size={170} list={false} slices={r.networks.map((n, i) => ({ label: n.name, value: n.clicks, color: pal[i % pal.length] }))} />
          <Legend items={r.networks.map((n, i) => ({ label: `${n.name}  ${share(n.clicks, r.networks.map((x) => x.clicks))}`, color: pal[i % pal.length] }))} />
        </View></Part>
        <Part name="Table"><Grid kind="ads" cols={[{ label: "", w: 30 }, { label: "Impressions", w: 14 }, { label: "Clicks", w: 14 }, { label: "CTR (%)", w: 13 }, { label: `Cost (${cur})`, w: 15 }, { label: "Conversions", w: 14 }]}
          rows={r.networks.map((n) => [n.name, fmt(n.impressions), fmt(n.clicks), fmt(ratio(n.clicks, n.impressions) * 100, 2), fmt(n.cost, 2), fmt(n.conversions, 2)])} /></Part>
      </SectionPage>

      <SectionPage ed={ed} client={client} section={section} title="Impression Share Performance">
        {r.dailyShare.length > 1 && (<Part name="Chart">
          <View style={{ paddingHorizontal: 10, marginBottom: 14 }}>
            <LineChart labels={r.dailyShare.map((d) => shortDay(d.date))} height={170}
              series={[{ name: "Search IS", color: "#9FCBB0", values: r.dailyShare.map((d) => d.search) }, { name: "Display IS", color: "#1BBF9A", values: r.dailyShare.map((d) => d.display) }]} />
            <Legend items={[{ label: "Search IS", color: "#9FCBB0" }, { label: "Display IS", color: "#1BBF9A" }]} />
          </View>
        </Part>)}
        <Part name="Table"><Grid kind="ads" cols={[{ label: "", w: 50 }, { label: "Search IS", w: 25 }, { label: "Display IS", w: 25 }]}
          rows={r.impressionShare.map((s) => [s.campaign, s.search == null ? "–" : fmt(s.search, 2), s.display == null ? "0.00" : fmt(s.display, 2)])} /></Part>
      </SectionPage>

      <SectionPage ed={ed} client={client} section={section} title="Campaign Performance">
        <Part name="Chart"><View style={{ alignItems: "center", marginBottom: 14 }}>
          <Donut size={170} list={false} slices={r.campaigns.map((x, i) => ({ label: x.name, value: x.clicks, color: pal[i % pal.length] }))} />
          <Legend items={r.campaigns.map((x, i) => ({ label: `${x.name}  ${share(x.clicks, r.campaigns.map((c) => c.clicks))}`, color: pal[i % pal.length] }))} />
        </View></Part>
        <Part name="Table"><Grid kind="ads" cols={[{ label: "", w: 26 }, { label: "Impressions", w: 12 }, { label: "Clicks", w: 10 }, { label: "CTR (%)", w: 10 }, { label: `Cost (${cur})`, w: 13 }, { label: `Average CPC (${cur})`, w: 16 }, { label: "Conversions", w: 13 }]}
          rows={r.campaigns.map((x) => [x.name, fmt(x.impressions), fmt(x.clicks), fmt(ratio(x.clicks, x.impressions) * 100, 2), fmt(x.cost, 2), fmt(ratio(x.cost, x.clicks), 2), fmt(x.conversions, 2)])} /></Part>
      </SectionPage>

      <SectionPage ed={ed} client={client} section={section} title={`Ad Group Performance - Top ${Math.min(15, r.adGroups.length) || 15}`}>
        <Grid kind="ads" cols={[{ label: "", w: 22 }, { label: "Campaign Name", w: 18 }, { label: "Clicks", w: 8 }, { label: `Average CPC (${cur})`, w: 13 }, { label: "CTR (%)", w: 9 }, { label: "Impressions", w: 10 }, { label: `Cost (${cur})`, w: 10 }, { label: "Conversions", w: 10 }]}
          rows={r.adGroups.map((g) => [g.name, g.campaign, fmt(g.clicks), fmt(ratio(g.cost, g.clicks), 2), fmt(ratio(g.clicks, g.impressions) * 100, 2), fmt(g.impressions), fmt(g.cost, 2), fmt(g.conversions, 2)])} />
      </SectionPage>

      <SectionPage ed={ed} client={client} section={section} title={`Ad Copy Performance - Top ${Math.min(20, r.ads.length) || 20}`}>
        <Grid kind="ads" cols={[{ label: "", w: 40 }, { label: "Clicks", w: 7 }, { label: `Average CPC (${cur})`, w: 10 }, { label: "CTR (%)", w: 7 }, { label: "Impressions", w: 10 }, { label: `Cost (${cur})`, w: 8 }, { label: "Conversions", w: 9 }, { label: "Campaign Name", w: 9 }]}
          rows={r.ads.map((a) => [
            <View key="ad">
              <Text style={{ fontSize: 7.5, color: "#1A0DAB", textDecoration: "underline" }}>{clean(a.headlines.length ? a.headlines.join(" | ") : "{ Dynamically Generated Headline }")}</Text>
              {a.url ? <Text style={{ fontSize: 7, color: "#1E8E3E", marginTop: 2 }}>{a.url.split("?")[0].replace(/\/$/, "")}</Text> : null}
              {a.descriptions.slice(0, 2).map((d, i) => <Text key={i} style={{ fontSize: 7, color: TEXT, marginTop: 1 }}>{clean(d)}</Text>)}
            </View>,
            fmt(a.clicks), fmt(ratio(a.cost, a.clicks), 2), fmt(ratio(a.clicks, a.impressions) * 100, 2), fmt(a.impressions), fmt(a.cost, 2), fmt(a.conversions, 2), a.campaign])} />
      </SectionPage>

      {r.calls.length > 0 && (
        <SectionPage ed={ed} client={client} section={section} title="Phone Calls">
          <Grid kind="ads" cols={[{ label: "", w: 28 }, { label: "Call source", w: 18 }, { label: "Call Status", w: 18 }, { label: "Caller Area Code", w: 18 }, { label: "Call Duration (Secs)", w: 18 }]}
            rows={r.calls.map((x) => [x.time, "Ad", x.status, x.areaCode, fmt(x.duration)])} />
        </SectionPage>
      )}

      <SectionPage ed={ed} client={client} section={section} title="Search Keywords">
        <Grid kind="ads" cols={[{ label: "", w: 36 }, { label: "Clicks", w: 9 }, { label: `Average CPC (${cur})`, w: 14 }, { label: "CTR (%)", w: 9 }, { label: "Impressions", w: 11 }, { label: `Cost (${cur})`, w: 10 }, { label: "Conversions", w: 11 }]}
          rows={r.keywords.map((k) => [`${k.name} (${k.match ? k.match[0] + k.match.slice(1).toLowerCase() : ""})`, fmt(k.clicks), fmt(ratio(k.cost, k.clicks), 2), fmt(ratio(k.clicks, k.impressions) * 100, 2), fmt(k.impressions), fmt(k.cost, 2), fmt(k.conversions, 2)])} />
      </SectionPage>

      <SectionPage ed={ed} client={client} section={section} title="Industry Averages">
        <Grid kind="ads" cols={[{ label: "Metric", w: 34, align: "left" }, { label: "Search", w: 33, align: "left" }, { label: "Display", w: 33, align: "left" }]}
          rows={[["CPC", `£${INDUSTRY.cpc[0]}`, `£${INDUSTRY.cpc[1]}`], ["CTR", `${INDUSTRY.ctr[0]}%`, `${INDUSTRY.ctr[1]}%`], ["CVR", `${INDUSTRY.cvr[0]}%`, `${INDUSTRY.cvr[1]}%`]]} />
      </SectionPage>
    </>
  );
}

// ---------- Website traffic (GA4) ----------
function WebDoc({ r, client, section, ed }: { r: WebReport; client: string; section?: string; ed?: Ed }) {
  const c = r.totals.cur, p = r.totals.prev;
  // GA4 definitions: engagement rate = engaged sessions ÷ sessions; sessions per user = sessions ÷ active users.
  const er = (t: typeof c) => ratio(t.engaged, t.sessions) * 100, spu = (t: typeof c) => ratio(t.sessions, t.activeUsers || t.users);
  const O = "#FF8A00";
  const month = monthName(r.month), prev = monthName(r.prev);
  const pctCell = (v: number | null) => <ChangeCell v={v} />;
  return (
    <>
      <SectionPage ed={ed} light client={client} section={section} title="Performance Overview">
        <Figures items={[
          { label: "Sessions", value: fmt(c.sessions), prev: fmt(p.sessions), change: change(c.sessions, p.sessions) },
          { label: "New users", value: fmt(c.newUsers), prev: fmt(p.newUsers), change: change(c.newUsers, p.newUsers) },
          { label: "Total users", value: fmt(c.users), prev: fmt(p.users), change: change(c.users, p.users) },
          { label: "Engagement rate", value: fmt(er(c), 2), unit: "%", prev: `${fmt(er(p), 2)}%`, change: change(er(c), er(p)) },
          { label: "Sessions per user", value: fmt(spu(c), 2), prev: fmt(spu(p), 2), change: change(spu(c), spu(p)) },
          { label: "Conversions", value: fmt(c.conversions), prev: fmt(p.conversions), change: change(c.conversions, p.conversions) },
        ]} />
      </SectionPage>

      <SectionPage ed={ed} light client={client} section={section} title="Visitor Sessions" note="Session: the period in which a user is on your website, until they leave completely (including multiple page views).">
        <Part name="Chart"><MonthLines label="Sessions" color={O} prevColor="#8E44AD" cur={r.daily.cur.map((d) => ({ date: d.date, v: d.sessions }))} prev={r.daily.prev.map((d) => ({ date: d.date, v: d.sessions }))} /></Part>
        <Part name="Table"><View style={{ marginTop: 14 }}>
          <Grid kind="web" cols={[{ label: "", w: 40 }, { label: "Sessions", w: 30 }, { label: "Sessions per user", w: 30 }]}
            rows={[[month, fmt(c.sessions), fmt(spu(c), 2)], [prev, fmt(p.sessions), fmt(spu(p), 2)], ["% change", pctCell(change(c.sessions, p.sessions)), pctCell(change(spu(c), spu(p)))]]} />
        </View></Part>
      </SectionPage>

      <SectionPage ed={ed} light client={client} section={section} title="Page Views">
        <Part name="Chart"><MonthLines label="Views" color={O} prevColor="#B5B5B5" cur={r.daily.cur.map((d) => ({ date: d.date, v: d.views }))} prev={r.daily.prev.map((d) => ({ date: d.date, v: d.views }))} /></Part>
        <Part name="Table"><View style={{ marginTop: 14 }}>
          <Grid kind="web" cols={[{ label: "", w: 50 }, { label: "Views", w: 50 }]}
            rows={[[month, fmt(c.views)], [prev, fmt(p.views)], ["% change", pctCell(change(c.views, p.views))]]} />
        </View></Part>
      </SectionPage>

      <SectionPage ed={ed} light client={client} section={section} title="Traffic Sources">
        <Part name="Chart"><PairBars color="#1BBF9A" items={r.sources.map((s) => ({ label: s.name, cur: s.sessions, prev: s.prev }))} /></Part>
        <Part name="Table"><View style={{ marginTop: 14 }}>
          <Grid kind="web" cols={[{ label: "", w: 60 }, { label: "Sessions", w: 40 }]} rows={r.channels.map((x) => [x.name, fmt(x.sessions)])} />
        </View></Part>
      </SectionPage>

      <SectionPage ed={ed} light client={client} section={section} title="Event Analysis">
        <Part name="Events table"><Grid kind="web" cols={[{ label: "", w: 60 }, { label: "Event count", w: 40 }]} rows={r.events.map((e) => [e.name, fmt(e.count)])} /></Part>
        <Part name="Key Event Analysis"><Text style={{ fontSize: 15, fontWeight: 600, color: "#333", textAlign: "center", marginTop: 20, marginBottom: 14 }}>Key Event Analysis</Text>
        <Grid kind="web" cols={[{ label: "", w: 60 }, { label: "Key events", w: 40 }]} rows={r.keyEvents.map((e) => [e.name, fmt(e.count)])} empty="No key events recorded this month." /></Part>
      </SectionPage>

      <SectionPage ed={ed} light client={client} section={section} title="Browser Performance">
        <Part name="Chart"><PairBars color={O} prevColor="#B5B5B5" items={r.browsers.map((b) => ({ label: b.name, cur: b.sessions, prev: 0 }))} /></Part>
        <Part name="Table"><View style={{ marginTop: 14 }}>
          <Grid kind="web" cols={[{ label: "", w: 22 }, { label: "New users", w: 14 }, { label: "Total users", w: 14 }, { label: "Sessions", w: 14 }, { label: "Bounce rate", w: 14 }, { label: "Average session duration", w: 22 }]}
            rows={r.browsers.map((b) => [b.name, fmt(b.newUsers), fmt(b.users), fmt(b.sessions), fmt(b.bounce, 2), dur(b.duration)])} />
        </View></Part>
      </SectionPage>

      <SectionPage ed={ed} light client={client} section={section} title="Device Performance">
        <Part name="Chart"><PairBars color={O} prevColor="#666666" items={r.devices.map((d) => ({ label: d.name, cur: d.sessions, prev: d.prev }))} /></Part>
        <Part name="Table"><View style={{ marginTop: 14 }}>
          <Grid kind="web" cols={[{ label: "", w: 60 }, { label: "Sessions", w: 40 }]} rows={r.devices.map((d) => [d.name, fmt(d.sessions)])} />
        </View></Part>
      </SectionPage>

      <SectionPage ed={ed} light client={client} section={section} title="Top 10 Landing Pages" note="Landing page: the page a user first views when they land on your website.">
        <Grid kind="web" cols={[{ label: "", w: 40 }, { label: "Sessions", w: 12 }, { label: "New users", w: 12 }, { label: "Bounce rate", w: 14 }, { label: "Average session duration", w: 22 }]}
          rows={r.landing.map((l) => [l.page, fmt(l.sessions), fmt(l.newUsers), fmt(l.bounce, 2), dur(l.duration)])} />
      </SectionPage>

    </>
  );
}

// ---------- Search Console ----------
function GscDoc({ r, client, section, ed }: { r: GscReport; client: string; section?: string; ed?: Ed }) {
  const c = r.totals.cur, p = r.totals.prev;
  const ctr = (t: typeof c) => ratio(t.clicks, t.impressions) * 100;
  return (
    <>
      <SectionPage ed={ed} light client={client} section={section} title="Search Performance Overview" note={`Google Search Console: ${r.account}`}>
        <Figures items={[
          { label: "Clicks", value: fmt(c.clicks), prev: fmt(p.clicks), change: change(c.clicks, p.clicks) },
          { label: "Impressions", value: fmt(c.impressions), prev: fmt(p.impressions), change: change(c.impressions, p.impressions) },
          { label: "CTR (%)", value: fmt(ctr(c), 2), unit: "%", prev: `${fmt(ctr(p), 2)}%`, change: change(ctr(c), ctr(p)) },
          { label: "Average position", value: c.position == null ? "–" : fmt(c.position, 1), prev: p.position == null ? "–" : fmt(p.position, 1), change: c.position != null && p.position != null ? change(c.position, p.position) : null, lowerIsBetter: true },
        ]} />
        <Part name="Clicks from Google chart"><Text style={{ fontSize: 13, fontWeight: 600, color: "#333", textAlign: "center", marginVertical: 10 }}>Clicks from Google</Text>
        <MonthLines label="Clicks" color="#22B07D" cur={r.daily.cur.map((d) => ({ date: d.date, v: d.clicks }))} prev={r.daily.prev.map((d) => ({ date: d.date, v: d.clicks }))} /></Part>
      </SectionPage>
      <SectionPage ed={ed} light client={client} section={section} title="Top Search Queries">
        <Grid kind="gsc" cols={[{ label: "", w: 40 }, { label: "Clicks", w: 11 }, { label: "Last month", w: 12 }, { label: "Impressions", w: 13 }, { label: "CTR (%)", w: 11 }, { label: "Position", w: 13 }]}
          rows={r.queries.map((q) => [q.query, fmt(q.clicks), fmt(q.prevClicks), fmt(q.impressions), fmt(ratio(q.clicks, q.impressions) * 100, 2), fmt(q.position, 1)])} />
      </SectionPage>
      <SectionPage ed={ed} light client={client} section={section} title="Top Pages">
        <Grid kind="gsc" cols={[{ label: "", w: 52 }, { label: "Clicks", w: 12 }, { label: "Impressions", w: 13 }, { label: "CTR (%)", w: 11 }, { label: "Position", w: 12 }]}
          rows={r.pages.map((x) => [x.page.replace(/^https?:\/\/(www\.)?/, ""), fmt(x.clicks), fmt(x.impressions), fmt(ratio(x.clicks, x.impressions) * 100, 2), fmt(x.position, 1)])} />
      </SectionPage>
    </>
  );
}

// ---------- Google Business Profile ----------
function GmbDoc({ r, client, section, ed }: { r: GmbReport; client: string; section?: string; ed?: Ed }) {
  const c = r.totals.cur, p = r.totals.prev;
  const f = (label: string, a: number, b: number): Fig => ({ label, value: fmt(a), prev: fmt(b), change: change(a, b) });
  const stars = (v: number) => "★".repeat(Math.round(v)) + "☆".repeat(5 - Math.round(v));
  return (
    <>
      <SectionPage ed={ed} light client={client} section={section} title="Business Profile Performance">
        <Figures items={[
          f("Profile views", c.searchViews + c.mapsViews, p.searchViews + p.mapsViews), f("Search views", c.searchViews, p.searchViews), f("Maps views", c.mapsViews, p.mapsViews),
          f("Calls", c.calls, p.calls), f("Website clicks", c.website, p.website), f("Direction requests", c.directions, p.directions),
          ...(c.messages || p.messages ? [f("Messages", c.messages, p.messages)] : []), ...(c.bookings || p.bookings ? [f("Bookings", c.bookings, p.bookings)] : []),
        ]} />
        <Part name="Profile Views chart"><Text style={{ fontSize: 13, fontWeight: 600, color: "#333", textAlign: "center", marginVertical: 10 }}>Profile Views</Text>
        <MonthLines label="Views" color="#4285F4" cur={r.daily.cur.map((d) => ({ date: d.date, v: d.views }))} prev={r.daily.prev.map((d) => ({ date: d.date, v: d.views }))} /></Part>
      </SectionPage>
      <SectionPage ed={ed} light client={client} section={section} title="How Customers Find You">
        <Part name="Views table"><Grid kind="gmb" cols={[{ label: "", w: 60 }, { label: "Views", w: 40 }]} rows={r.views.map((v) => [v.label, fmt(v.value)])} /></Part>
        <Part name="Customer Actions"><Text style={{ fontSize: 15, fontWeight: 600, color: "#333", textAlign: "center", marginTop: 22, marginBottom: 14 }}>Customer Actions</Text>
        <Grid kind="gmb" cols={[{ label: "", w: 40 }, { label: monthName(r.month), w: 20 }, { label: monthName(r.prev), w: 20 }, { label: "% change", w: 20 }]}
          rows={([["Calls", c.calls, p.calls], ["Website clicks", c.website, p.website], ["Direction requests", c.directions, p.directions], ["Messages", c.messages, p.messages], ["Bookings", c.bookings, p.bookings]] as [string, number, number][])
            .map(([l, a, b]) => [l, fmt(a), fmt(b), <ChangeCell key="c" v={change(a, b)} />])} /></Part>
      </SectionPage>
      {r.reviews && (
        <SectionPage ed={ed} light client={client} section={section} title="Google Reviews">
          <Figures items={[
            { label: "New reviews this month", value: fmt(r.reviews.count), prev: `${fmt(r.reviews.total)} in total`, change: null },
            { label: "Average rating this month", value: r.reviews.average == null ? "–" : fmt(r.reviews.average, 1), prev: r.reviews.overall == null ? "" : `${fmt(r.reviews.overall, 1)} overall`, change: null },
            { label: "Replied to", value: fmt(r.reviews.replied), prev: `of ${fmt(r.reviews.count)}`, change: null },
          ]} />
          <Part name="Reviews table"><Grid kind="gmb" cols={[{ label: "Date", w: 14 }, { label: "Reviewer", w: 18, align: "left" }, { label: "Rating", w: 14 }, { label: "Review", w: 54, align: "left" }]}
            rows={r.reviews.latest.map((x) => [x.date, x.author, stars(x.rating), x.text || "(no text)"])} empty="No new reviews this month." /></Part>
        </SectionPage>
      )}
    </>
  );
}

// ---------- Meta Ads ----------
function MetaDoc({ r, client, section, ed }: { r: MetaReport; client: string; section?: string; ed?: Ed }) {
  const c = r.totals.cur, p = r.totals.prev, cur = r.currency;
  const ctr = (t: typeof c) => ratio(t.clicks, t.impressions) * 100, cpc = (t: typeof c) => ratio(t.cost, t.clicks), cpl = (t: typeof c) => ratio(t.cost, t.leads);
  return (
    <>
      <SectionPage ed={ed} client={client} section={section} title="Account Performance Overview">
        <Figures items={[
          { label: "Impressions", value: fmt(c.impressions), prev: fmt(p.impressions), change: change(c.impressions, p.impressions) },
          { label: "Reach", value: fmt(c.reach), prev: fmt(p.reach), change: change(c.reach, p.reach) },
          { label: "Clicks", value: fmt(c.clicks), prev: fmt(p.clicks), change: change(c.clicks, p.clicks) },
          { label: "CTR (%)", value: fmt(ctr(c), 2), unit: "%", prev: `${fmt(ctr(p), 2)}%`, change: change(ctr(c), ctr(p)) },
          { label: "Amount spent", value: fmt(c.cost, 2), prefix: cur, prev: money(p.cost, cur), change: change(c.cost, p.cost), lowerIsBetter: true },
          { label: "Cost per click", value: fmt(cpc(c), 2), prefix: cur, prev: money(cpc(p), cur), change: change(cpc(c), cpc(p)), lowerIsBetter: true },
          { label: "Leads", value: fmt(c.leads), prev: fmt(p.leads), change: change(c.leads, p.leads) },
          { label: "Cost per lead", value: c.leads ? fmt(cpl(c), 2) : "–", prefix: c.leads ? cur : undefined, prev: p.leads ? money(cpl(p), cur) : "–", change: c.leads && p.leads ? change(cpl(c), cpl(p)) : null, lowerIsBetter: true },
        ]} />
        <Part name="Click Performance chart"><Text style={{ fontSize: 13, fontWeight: 600, color: "#333", textAlign: "center", marginVertical: 10 }}>Click Performance</Text>
        <MonthLines label="Clicks" color="#0866FF" cur={r.daily.cur.map((d) => ({ date: d.date, v: d.clicks }))} prev={r.daily.prev.map((d) => ({ date: d.date, v: d.clicks }))} /></Part>
      </SectionPage>
      <SectionPage ed={ed} client={client} section={section} title="Campaign Performance">
        <Part name="Campaigns table"><Grid kind="meta" cols={[{ label: "", w: 30 }, { label: "Impressions", w: 12 }, { label: "Reach", w: 11 }, { label: "Clicks", w: 9 }, { label: "CTR (%)", w: 9 }, { label: `Spent (${cur})`, w: 11 }, { label: "Leads", w: 8 }, { label: `CPL (${cur})`, w: 10 }]}
          rows={r.campaigns.map((x) => [x.name, fmt(x.impressions), fmt(x.reach), fmt(x.clicks), fmt(ratio(x.clicks, x.impressions) * 100, 2), fmt(x.cost, 2), fmt(x.leads), x.leads ? fmt(x.cost / x.leads, 2) : "–"])} /></Part>
        {r.ads.length > 0 && <Part name="Top Ads">
          <Text style={{ fontSize: 15, fontWeight: 600, color: "#333", textAlign: "center", marginTop: 22, marginBottom: 14 }}>Top Ads</Text>
          <Grid kind="meta" cols={[{ label: "", w: 32 }, { label: "Campaign", w: 24 }, { label: "Impressions", w: 12 }, { label: "Clicks", w: 10 }, { label: `Spent (${cur})`, w: 12 }, { label: "Leads", w: 10 }]}
            rows={r.ads.map((x) => [x.name, x.campaign, fmt(x.impressions), fmt(x.clicks), fmt(x.cost, 2), fmt(x.leads)])} />
        </Part>}
      </SectionPage>
    </>
  );
}

// ---------- Lead analysis (GoHighLevel / monday.com) ----------
function LeadsDoc({ r, client, section, ed }: { r: LeadsReport; client: string; section?: string; ed?: Ed }) {
  const c = r.totals.cur, p = r.totals.prev;
  const conv = (t: typeof c) => ratio(t.won, t.leads) * 100;
  const f = (label: string, a: number, b: number): Fig => ({ label, value: fmt(a), prev: fmt(b), change: change(a, b) });
  const from = r.provider === "ghl" ? "GoHighLevel" : "monday.com";
  return (
    <>
      <SectionPage ed={ed} client={client} section={section} title="Lead Overview" note={`Leads received this month from ${from} (${r.sourceName}), compared with ${monthName(r.prev)}. Won and lost count this month's leads that have reached that stage so far.`}>
        <Figures items={[
          f("Leads", c.leads, p.leads), f("Won", c.won, p.won),
          { label: "Conversion rate", value: fmt(conv(c), 1), unit: "%", prev: `${fmt(conv(p), 1)}%`, change: change(conv(c), conv(p)) },
          f("Still open", c.open, p.open), { ...f("Lost", c.lost, p.lost), lowerIsBetter: true },
          ...(r.hasValue ? [
            { label: "Open pipeline value", value: fmt(c.pipeline), prev: fmt(p.pipeline), change: change(c.pipeline, p.pipeline) },
            { label: "Won value", value: fmt(c.wonValue), prev: fmt(p.wonValue), change: change(c.wonValue, p.wonValue) },
          ] : []),
        ]} />
        <Part name="Leads per Day chart"><Text style={{ fontSize: 13, fontWeight: 600, color: "#333", textAlign: "center", marginVertical: 10 }}>Leads per Day</Text>
        <MonthLines label="Leads" color="#E8590C" cur={r.daily.cur.map((d) => ({ date: d.date, v: d.leads }))} prev={r.daily.prev.map((d) => ({ date: d.date, v: d.leads }))} /></Part>
      </SectionPage>
      <SectionPage ed={ed} client={client} section={section} title="Lead Sources & Stages">
        <Part name="Sources table"><Grid kind="leads" cols={[{ label: "Source", w: 40 }, { label: monthName(r.month), w: 15 }, { label: monthName(r.prev), w: 15 }, { label: "% change", w: 15 }, { label: "Won", w: 15 }]}
          rows={r.sources.map((x) => [x.name, fmt(x.leads), fmt(x.prev), <ChangeCell key="c" v={change(x.leads, x.prev)} />, fmt(x.won)])} empty="No leads this month." /></Part>
        <Part name="Where This Month's Leads Are Now"><Text style={{ fontSize: 15, fontWeight: 600, color: "#333", textAlign: "center", marginTop: 22, marginBottom: 14 }}>{"Where This Month's Leads Are Now"}</Text>
        <Grid kind="leads" cols={[{ label: "Stage", w: 60 }, { label: "Leads", w: 20 }, { label: "Share", w: 20 }]}
          rows={r.stages.map((x) => [x.name, fmt(x.count), share(x.count, r.stages.map((y) => y.count))])} empty="No leads this month." /></Part>
      </SectionPage>
    </>
  );
}

// ---------- Keyword ranks ----------
// "https://site.com/a/b/long-page-name/" -> "/…/long-page-name" (fits the column).
const shortPath = (u: string | null) => {
  if (!u) return "–";
  const path = u.replace(/^https?:\/\/[^/]+/, "").replace(/\/$/, "") || "/";
  const parts = path.split("/").filter(Boolean);
  const out = parts.length > 1 ? `/…/${parts[parts.length - 1]}` : path;
  return out.length > 34 ? `${out.slice(0, 33)}…` : out;
};
function RanksDoc({ r, client, section, ed }: { r: RanksReport; client: string; section?: string; ed?: Ed }) {
  const s2 = r.summary;
  const chg = (v: number | null) => (v == null || v === 0 ? "–" : <Text style={{ fontSize: 7.5, textAlign: "center", color: v > 0 ? UP : DOWN }}>{v > 0 ? "▲" : "▼"} {Math.abs(v)}</Text>);
  return (
    <>
      <SectionPage ed={ed} light client={client} section={section} title="Keyword Ranking Overview" note={`Google rankings for ${r.domain}${r.checked ? `, checked ${r.checked}` : ""}. Change = places gained or lost over the last month.`}>
        <Figures items={[
          { label: "Keywords tracked", value: fmt(s2.tracked), prev: "", change: null },
          { label: "In the top 3", value: fmt(s2.top3), prev: "", change: null },
          { label: "On page 1 (top 10)", value: fmt(s2.top10), prev: "", change: null },
          { label: "Moved up", value: fmt(s2.up), prev: "", change: null },
          { label: "Moved down", value: fmt(s2.down), prev: "", change: null },
          { label: "Cited in AI Overview", value: fmt(s2.aiCited), prev: "", change: null },
        ]} />
      </SectionPage>
      <SectionPage ed={ed} light client={client} section={section} title="Keyword Rankings">
        <Grid kind="ranks" cols={[{ label: "Keyword", w: 30, align: "left" }, { label: "Location", w: 16 }, { label: "Rank", w: 8 }, { label: "Change", w: 9 }, { label: "Best", w: 8 }, { label: "Volume", w: 9 }, { label: "Ranking page", w: 20, align: "left" }]}
          rows={r.rows.map((x) => [x.keyword, x.location || "–", x.rank == null ? ">100" : String(x.rank), chg(x.change), x.best == null ? "–" : String(x.best), x.volume == null ? "–" : fmt(x.volume), shortPath(x.url)])} />
      </SectionPage>
    </>
  );
}

// ---------- AI insights ----------
function AiDoc({ r, client, section, ed }: { r: AiReport; client: string; section?: string; ed?: Ed }) {
  const m = (v: [number, number | null], label: string): Fig => ({ label, value: fmt(v[0]), prev: v[1] == null ? "" : fmt(v[1]), change: v[1] == null ? null : change(v[0], v[1]) });
  return (
    <>
      <SectionPage ed={ed} light client={client} section={section} title="AI Search Visibility" note={`How ChatGPT, Gemini, Perplexity and Google AI Overview talk about ${r.domain} (check of ${r.checkedAt}; grey figures are the previous check).`}>
        <Figures items={[{ label: `AI visibility score (${r.band})`, key: "AI visibility score", value: r.score == null ? "–" : fmt(r.score), unit: "/100", prev: "", change: null }, m(r.metrics.mentions, "Mentions"), m(r.metrics.citations, "Citations"), m(r.metrics.pages, "Cited pages")]} />
        <Text style={{ fontSize: 9, color: MUTED, textAlign: "center", marginBottom: 14 }}>{clean(r.note)}</Text>
        <Part name="AI assistants table"><Grid kind="ai" cols={[{ label: "AI assistant", w: 50, align: "left" }, { label: "Share of mentions", w: 25 }, { label: "Answers naming you", w: 25 }]}
          rows={r.engines.map((e) => [e.name, `${fmt(e.share * 100, 1)}%`, fmt(e.mentions)])} /></Part>
      </SectionPage>
      <SectionPage ed={ed} light client={client} section={section} title="Topics">
        <Part name="Where AI recommends you"><Grid kind="ai" cols={[{ label: "Where AI recommends you", w: 70, align: "left" }, { label: "Visibility", w: 30 }]} rows={r.strong.map((t) => [t.topic, fmt(t.visibility)])} empty="Not mentioned in any topic yet." /></Part>
        <Part name="Opportunities"><Text style={{ fontSize: 15, fontWeight: 600, color: "#333", textAlign: "center", marginTop: 22, marginBottom: 14 }}>Opportunities</Text>
        <Grid kind="ai" cols={[{ label: "Topic where others are named instead", w: 50, align: "left" }, { label: "Brands AI names instead", w: 50, align: "left" }]} rows={r.gaps.map((g) => [g.topic, g.competitors.join(", ") || "–"])} empty="No gaps found." /></Part>
        <Part name="Websites AI Cites Most"><Text style={{ fontSize: 15, fontWeight: 600, color: "#333", textAlign: "center", marginTop: 22, marginBottom: 14 }}>Websites AI Cites Most</Text>
        <Grid kind="ai" cols={[{ label: "Website", w: 70, align: "left" }, { label: "Answers citing it", w: 30 }]} rows={r.sources.map((x) => [x.domain, fmt(x.answers)])} /></Part>
      </SectionPage>
      {r.insights.length > 0 && (
        <SectionPage ed={ed} light client={client} section={section} title="AI Visibility Recommendations">
          {r.insights.map((i, k) => (
            <View key={k} style={{ marginBottom: 12, padding: 12, borderWidth: 1, borderColor: LINE, borderRadius: 8 }} wrap={false}>
              <Text style={{ fontSize: 10.5, fontWeight: 700, color: INK, marginBottom: 3 }}>{clean(i.title)}</Text>
              <Text style={{ fontSize: 8.5, color: TEXT, lineHeight: 1.45 }}>{clean(i.body)}</Text>
            </View>
          ))}
        </SectionPage>
      )}
    </>
  );
}

// ---------- Observations & recommendations ----------
function RecsDoc({ r, client, section, ed }: { r: RecsReport; client: string; section?: string; ed?: Ed }) {
  const PR: Record<string, string> = { high: "#D9534F", medium: "#E0A526", low: "#7A8090" };
  const H = ({ children }: { children: string }) => <Text style={{ fontSize: 13, fontWeight: 600, color: "#333", marginTop: 16, marginBottom: 8, marginHorizontal: 8 }}>{children}</Text>;
  return (
    <>
      <SectionPage ed={ed} light client={client} section={section} title="Observations & Recommendations">
        <Part name="Summary"><Text style={{ fontSize: 10, color: INK, lineHeight: 1.55, marginHorizontal: 8, marginBottom: 6 }}>{clean(r.summary)}</Text></Part>
        {r.wins.length > 0 && <Part name="What went well"><H>What went well</H>{r.wins.map((w, i) => <Text key={i} style={{ fontSize: 9, color: TEXT, lineHeight: 1.5, marginHorizontal: 8, marginBottom: 3 }}>✓  {clean(w)}</Text>)}</Part>}
        <Part name="Observations"><H>Observations</H>
        <Grid kind="recs" cols={[{ label: "Area", w: 22, align: "left" }, { label: "What we saw", w: 78, align: "left" }]} rows={r.observations.map((o) => [o.area, o.text])} /></Part>
        <Part name="Recommendations"><H>Recommendations</H>
        {r.recommendations.map((x, i) => (
          <View key={i} style={{ marginHorizontal: 8, marginBottom: 10, padding: 12, borderWidth: 1, borderColor: LINE, borderRadius: 8, borderLeftWidth: 4, borderLeftColor: PR[x.priority] ?? MUTED }} wrap={false}>
            <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 4 }}>
              <Text style={{ fontSize: 10.5, fontWeight: 700, color: INK, maxWidth: "75%" }}>{String(i + 1).padStart(2, "0")}  {clean(x.title)}</Text>
              <Text style={{ fontSize: 7.5, fontWeight: 700, color: PR[x.priority] ?? MUTED }}>{x.priority.toUpperCase()} · {clean(x.area).toUpperCase()}</Text>
            </View>
            <Text style={{ fontSize: 8.5, color: TEXT, lineHeight: 1.45 }}><Text style={{ fontWeight: 700 }}>Why: </Text>{clean(x.why)}</Text>
            <Text style={{ fontSize: 8.5, color: TEXT, lineHeight: 1.45, marginTop: 2 }}><Text style={{ fontWeight: 700 }}>Action: </Text>{clean(x.action)}</Text>
          </View>
        ))}</Part>
        {r.nextMonth.length > 0 && <Part name="Focus for next month"><H>Focus for next month</H>{r.nextMonth.map((w, i) => <Text key={i} style={{ fontSize: 9, color: TEXT, lineHeight: 1.5, marginHorizontal: 8, marginBottom: 3 }}>→  {clean(w)}</Text>)}</Part>}
      </SectionPage>
    </>
  );
}

const SECTION_TITLE: Record<ReportKind, string> = {
  gmb: "Google Business Profile", gsc: "Google Search Console", web: "Website Traffic (GA4)", ads: "Google Ads", meta: "Meta Ads", leads: "Lead Analysis",
  ranks: "Keyword Rank Report", recs: "Observations & Recommendations", ai: "AI Insights",
};
const ORDER: ReportKind[] = ["gmb", "gsc", "web", "ads", "meta", "leads", "ranks", "ai", "recs"];

function Sections({ kind, data, client, edits }: { kind: ReportKind; data: any; client: string; edits: ReportEdits | null }) {
  const section = SECTION_TITLE[kind];
  const ed: Ed = { kind, edits };
  // Rewritten text replaces what was generated.
  if (kind === "recs" && edits?.recs) data = edits.recs;
  if (kind === "ai" && edits?.aiInsights) data = { ...data, insights: edits.aiInsights };
  switch (kind) {
    case "ads": return <AdsDoc r={data as AdsReport} client={client} section={section} ed={ed} />;
    case "web": return <WebDoc r={data as WebReport} client={client} section={section} ed={ed} />;
    case "gmb": return <GmbDoc r={data as GmbReport} client={client} section={section} ed={ed} />;
    case "meta": return <MetaDoc r={data as MetaReport} client={client} section={section} ed={ed} />;
    case "leads": return <LeadsDoc r={data as LeadsReport} client={client} section={section} ed={ed} />;
    case "ranks": return <RanksDoc r={data as RanksReport} client={client} section={section} ed={ed} />;
    case "ai": return <AiDoc r={data as AiReport} client={client} section={section} ed={ed} />;
    case "recs": return <RecsDoc r={data as RecsReport} client={client} section={section} ed={ed} />;
    default: return <GscDoc r={data as GscReport} client={client} section={section} ed={ed} />;
  }
}

// One report per client and month: a cover, a contents page, then every section in order.
export function monthlyReportDoc(month: string, client: string, sections: { kind: ReportKind; data: any }[], edits: ReportEdits | null = null) {
  const list = ORDER.map((k) => sections.find((x) => x.kind === k)).filter((x): x is { kind: ReportKind; data: any } => !!x && !sectionHidden(edits, x.kind));
  const extra = edits?.custom ?? [];
  return (
    <Document title={`Monthly Report - ${client} - ${monthName(month)}`} author="DigitalRYZE" creator="RyzeIQ">
      <Cover client={client} month={month} />
      <SectionPage light client={client} title="What's in this report">
          {list.map((x, i) => (
            <View key={x.kind} style={{ flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: 40, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: LINE }}>
              <Text style={{ fontSize: 16, fontWeight: 700, color: THEME[x.kind].accent, width: 34 }}>{String(i + 1).padStart(2, "0")}</Text>
              <Text style={{ fontSize: 13, color: INK }}>{SECTION_TITLE[x.kind]}</Text>
            </View>
          ))}
          {extra.map((c, i) => (
            <View key={c.id} style={{ flexDirection: "row", alignItems: "center", gap: 12, marginHorizontal: 40, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: LINE }}>
              <Text style={{ fontSize: 16, fontWeight: 700, color: "#FF6B2C", width: 34 }}>{String(list.length + i + 1).padStart(2, "0")}</Text>
              <Text style={{ fontSize: 13, color: INK }}>{clean(c.title || "Notes")}</Text>
            </View>
          ))}
      </SectionPage>
      {list.map((x) => <Sections key={x.kind} kind={x.kind} data={x.data} client={client} edits={edits} />)}
      {extra.map((c) => (
        <SectionPage key={c.id} light client={client} title={c.title || "Notes"}>
          <Text style={{ fontSize: 10, color: TEXT, lineHeight: 1.6, marginHorizontal: 8 }}>{clean(c.body)}</Text>
        </SectionPage>
      ))}
    </Document>
  );
}
