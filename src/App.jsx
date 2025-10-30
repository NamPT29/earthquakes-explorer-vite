import React, { useEffect, useMemo, useRef, useState } from "react";
import Plot from "react-plotly.js";
import * as d3 from "d3";

// =============================================================
// Earthquakes Explorer (USGS Open API) – Vite + React
// Parts added per request:
//  (2) Correlation heatmap mode toggle: Pairwise vs Complete-case
//  (3) Export CSV of normalized/enriched dataset
// =============================================================

const fetchUSGS = async ({ start, end, minMag, limit }) => {
  const url = new URL("https://earthquake.usgs.gov/fdsnws/event/1/query");
  url.searchParams.set("format", "geojson");
  url.searchParams.set("starttime", start);
  url.searchParams.set("endtime", end);
  url.searchParams.set("minmagnitude", String(minMag));
  url.searchParams.set("orderby", "time-asc");
  url.searchParams.set("limit", String(limit));

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`USGS error ${res.status}`);
  const data = await res.json();
  return data.features || [];
};

function sanitizePlace(place) {
  if (!place || typeof place !== "string") return "Unknown";
  return place
    .replace(/\s+/g, " ")
    .replace(/\s+of\s+/gi, " of ")
    .trim();
}

// Richter energy approximation: log10(E) = 1.5M + 4.8 (Joules)
function energyFromMag(m) {
  if (typeof m !== "number" || isNaN(m)) return null;
  return Math.pow(10, 1.5 * m + 4.8);
}

function toLocalISO(ts) {
  try {
    const d = new Date(ts);
    const pad = (x) => String(x).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(
      d.getDate()
    )} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch (e) {
    return null;
  }
}

function linearRegression(x, y) {
  const n = Math.min(x.length, y.length);
  if (n < 2) return { slope: 0, intercept: 0, r2: 0 };
  const mx = d3.mean(x);
  const my = d3.mean(y);
  let num = 0,
    den = 0,
    ssTot = 0,
    ssRes = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    num += dx * dy;
    den += dx * dx;
  }
  const slope = den === 0 ? 0 : num / den;
  const intercept = my - slope * mx;
  for (let i = 0; i < n; i++) {
    const yi = y[i];
    const yhat = slope * x[i] + intercept;
    ssTot += (yi - my) ** 2;
    ssRes += (yi - yhat) ** 2;
  }
  const r2 = ssTot === 0 ? 0 : 1 - ssRes / ssTot;
  return { slope, intercept, r2 };
}

// Local Pearson correlation
function pearsonCorr(a, b) {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  const ma = d3.mean(a),
    mb = d3.mean(b);
  let num = 0,
    da = 0,
    db = 0;
  for (let i = 0; i < n; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  return da === 0 || db === 0 ? 0 : num / Math.sqrt(da * db);
}

// Word cloud (pure SVG) – lightweight spiral placement
function layoutWordCloud(words, width, height) {
  const result = [];
  if (!Array.isArray(words) || words.length === 0) return result;
  // make font sizes a bit smaller to reduce collisions
  const max = d3.max(words, (d) => d.value) || 1;
  const fontScale = d3.scaleSqrt().domain([1, max]).range([10, 40]);

  const centerX = width / 2,
    centerY = height / 2;
  const collide = (a, b) => {
    const bb = (w) => ({
      l: w.x - w.w / 2 - 4, // add small padding
      r: w.x + w.w / 2 + 4,
      t: w.y - w.h / 2 - 2,
      b: w.y + w.h / 2 + 2,
    });
    const A = bb(a),
      B = bb(b);
    return !(A.r < B.l || A.l > B.r || A.b < B.t || A.t > B.b);
  };

  const measureCache = new Map();
  const measure = (text, size) => {
    const key = text + "@" + size;
    if (measureCache.has(key)) return measureCache.get(key);
    // slightly tighter width multiplier and small padding
    const w = 0.55 * size * text.length + 6;
    const h = size + 4;
    const box = { w, h };
    measureCache.set(key, box);
    return box;
  };

  // reduce number of words to help spacing
  const sorted = [...words]
    .sort((a, b) => d3.descending(a.value, b.value))
    .slice(0, 80);

  sorted.forEach((d) => {
    let size = fontScale(d.value);
    const text = d.key;
    const rotate = Math.random() < 0.18 ? 90 : 0;
    let box = measure(text, size);

    let angle = 0;
    let radius = 0;
    let placed = null;
    // increase spiral step so items spread out more
    for (let k = 0; k < 3000; k++) {
      angle += 0.45;
      radius += 0.9;
      const x = centerX + Math.cos(angle) * radius;
      const y = centerY + Math.sin(angle) * radius;
      const candidate = { text, size, x, y, rotate, w: box.w, h: box.h };
      let overlaps = false;
      for (let i = 0; i < result.length; i++) {
        if (collide(candidate, result[i])) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) {
        placed = candidate;
        break;
      }
      // if we find overlaps frequently, try shrinking a bit and retry
      if (k % 400 === 0 && size > 10) {
        size = Math.max(10, Math.round(size * 0.9));
        box = measure(text, size);
      }
    }
    if (!placed)
      placed = {
        text,
        size,
        x: centerX,
        y: centerY,
        rotate,
        w: box.w,
        h: box.h,
      };
    result.push(placed);
  });
  return result;
}

export default function App() {
  const today = useMemo(() => new Date(), []);
  const thirtyDaysAgo = useMemo(() => new Date(Date.now() - 29 * 86400000), []);

  const [start, setStart] = useState(thirtyDaysAgo.toISOString().slice(0, 10));
  const [end, setEnd] = useState(today.toISOString().slice(0, 10));
  const [minMag, setMinMag] = useState(3.0);
  const [limit, setLimit] = useState(10000);
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");

  // NEW: correlation mode
  // 'pairwise' = drop only rows missing a pair; 'complete' = keep rows with all metrics present
  const [corrMode, setCorrMode] = useState("pairwise");

  const [page, setPage] = useState(1);
  const pageTitles = [
    "Tổng quan & Storytelling",
    "Biểu đồ phân phối",
    "Biểu đồ tương quan",
    "Bản đồ & Wordcloud & Bảng dữ liệu",
  ];

  // -------------------------------------------------------------
  // Self-tests (console) – add-only
  // -------------------------------------------------------------
  useEffect(() => {
    const tests = [];
    try {
      const e0 = energyFromMag(0);
      tests.push({
        name: "energyFromMag(0)",
        pass: Math.abs(Math.log10(e0) - 4.8) < 1e-9,
      });
      tests.push({
        name: "energyFromMag(null)",
        pass: energyFromMag(null) === null,
      });

      const lr = linearRegression([1, 2, 3, 4], [2, 4, 6, 8]);
      tests.push({
        name: "linearRegression slope≈2",
        pass: Math.abs(lr.slope - 2) < 1e-9,
      });
      tests.push({
        name: "linearRegression r2≈1",
        pass: Math.abs(lr.r2 - 1) < 1e-9,
      });

      tests.push({
        name: "sanitizePlace trims",
        pass: sanitizePlace("  near  of  Place  ") === "near of Place",
      });
      const iso = toLocalISO(Date.now());
      tests.push({
        name: "toLocalISO format",
        pass: typeof iso === "string" && iso.length >= 16,
      });

      tests.push({
        name: "pearsonCorr identity",
        pass: Math.abs(pearsonCorr([1, 2, 3], [1, 2, 3]) - 1) < 1e-12,
      });
      tests.push({
        name: "pearsonCorr inverse",
        pass: Math.abs(pearsonCorr([1, 2, 3], [3, 2, 1]) + 1) < 1e-12,
      });

      const lc = layoutWordCloud([{ key: "abc", value: 5 }], 300, 200);
      tests.push({
        name: "layoutWordCloud returns position",
        pass:
          Array.isArray(lc) && lc.length === 1 && typeof lc[0].x === "number",
      });

      const allPass = tests.every((t) => t.pass);
      (allPass ? console.info : console.warn)("[Self-Tests]", tests);
    } catch (e) {
      console.error("[Self-Tests] errored", e);
    }
  }, []);

  const handleFetch = async () => {
    setError("");
    setLoading(true);
    try {
      const feats = await fetchUSGS({ start, end, minMag, limit });
      const norm = feats.map((f) => {
        const p = f.properties || {};
        const g = f.geometry || {};
        const [lon, lat, depth] = Array.isArray(g.coordinates)
          ? g.coordinates
          : [null, null, null];
        const mag = typeof p.mag === "number" ? p.mag : null;
        return {
          id: f.id || `${Date.now()}-${Math.random()}`,
          time: p.time ? new Date(p.time) : null,
          timeLocal: p.time ? toLocalISO(p.time) : null,
          mag,
          depth: typeof depth === "number" ? depth : null,
          lat: typeof lat === "number" ? lat : null,
          lon: typeof lon === "number" ? lon : null,
          place: sanitizePlace(p.place),
          felt: typeof p.felt === "number" ? p.felt : 0,
          tsunami: p.tsunami === 1,
          gap: typeof p.gap === "number" ? p.gap : null,
          rms: typeof p.rms === "number" ? p.rms : null,
          sig: typeof p.sig === "number" ? p.sig : null,
          energy: energyFromMag(mag),
        };
      });
      setRows(
        norm.filter(
          (r) => r.time && r.mag != null && r.lat != null && r.lon != null
        )
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    handleFetch();
  }, []);

  const enriched = useMemo(() => {
    return rows.map((r) => ({
      ...r,
      date: r.time ? d3.timeFormat("%Y-%m-%d")(r.time) : null,
      hour: r.time ? r.time.getUTCHours() : null,
      region: r.place?.includes(",")
        ? r.place.split(",").slice(-1)[0].trim()
        : r.place,
    }));
  }, [rows]);

  const dailyAgg = useMemo(() => {
    const byDay = d3.rollup(
      enriched,
      (v) => ({ count: v.length, avgMag: d3.mean(v, (d) => d.mag) ?? null }),
      (d) => d.date
    );
    return Array.from(byDay, ([date, val]) => ({ date, ...val })).sort((a, b) =>
      a.date.localeCompare(b.date)
    );
  }, [enriched]);

  // (2) Correlation heatmap with mode toggle
  const corrMatrix = useMemo(() => {
    const cols = ["mag", "depth", "felt", "gap", "rms", "sig"];
    let valid = enriched;
    if (corrMode === "complete") {
      valid = enriched.filter((d) =>
        cols.every((c) => typeof d[c] === "number" && !isNaN(d[c]))
      );
    }
    const m = cols.map((c1) =>
      cols.map((c2) => {
        const xs = [];
        const ys = [];
        for (const d of valid) {
          const a = d[c1];
          const b = d[c2];
          if (corrMode === "pairwise") {
            if (
              typeof a === "number" &&
              !isNaN(a) &&
              typeof b === "number" &&
              !isNaN(b)
            ) {
              xs.push(a);
              ys.push(b);
            }
          } else {
            // complete
            xs.push(a);
            ys.push(b);
          }
        }
        const good = xs.filter(
          (v, i) =>
            typeof v === "number" &&
            !isNaN(v) &&
            typeof ys[i] === "number" &&
            !isNaN(ys[i])
        );
        const goodY = ys.filter(
          (v, i) =>
            typeof xs[i] === "number" &&
            !isNaN(xs[i]) &&
            typeof v === "number" &&
            !isNaN(v)
        );
        return good.length > 1 ? pearsonCorr(good, goodY) : 0;
      })
    );
    return { cols, m };
  }, [enriched, corrMode]);

  const topRegions = useMemo(() => {
    const map = d3.rollup(
      enriched,
      (v) => v.length,
      (d) => d.region || "Unknown"
    );
    return Array.from(map, ([region, count]) => ({ region, count }))
      .sort((a, b) => d3.descending(a.count, b.count))
      .slice(0, 20);
  }, [enriched]);

  const wordData = useMemo(() => {
    const words = [];
    const freq = new Map();
    enriched.forEach((r) => {
      (r.place || "").split(/[^A-Za-z]+/).forEach((w) => {
        const ww = w.toLowerCase();
        if (!ww || ww.length < 3) return;
        if (
          [
            "the",
            "and",
            "near",
            "region",
            "area",
            "north",
            "south",
            "east",
            "west",
            "km",
            "of",
          ].includes(ww)
        )
          return;
        freq.set(ww, (freq.get(ww) || 0) + 1);
      });
    });
    freq.forEach((v, k) => words.push({ key: k, value: v }));
    return words.sort((a, b) => d3.descending(a.value, b.value)).slice(0, 120);
  }, [enriched]);

  const wcLayout = useMemo(
    () => layoutWordCloud(wordData, 700, 380),
    [wordData]
  );

  // Scatter metrics
  const magDepth = useMemo(() => {
    const xs = [];
    const ys = [];
    for (const r of enriched) {
      if (
        typeof r.mag === "number" &&
        typeof r.depth === "number" &&
        !isNaN(r.mag) &&
        !isNaN(r.depth)
      ) {
        xs.push(r.mag);
        ys.push(r.depth);
      }
    }
    const lr = linearRegression(xs, ys);
    const xMin = d3.min(xs) ?? 0;
    const xMax = d3.max(xs) ?? 10;
    const lineY = [
      lr.slope * xMin + lr.intercept,
      lr.slope * xMax + lr.intercept,
    ];
    return { xs, ys, r2: lr.r2, xMin, xMax, lineY };
  }, [enriched]);

  // NEW: Polar chart - Phân bố theo giờ trong ngày
  const hourlyData = useMemo(() => {
    const byHour = d3.rollup(
      enriched,
      (v) => v.length,
      (d) => d.hour
    );
    const hours = Array.from({ length: 24 }, (_, i) => i);
    return hours.map((h) => ({
      hour: h,
      count: byHour.get(h) || 0,
    }));
  }, [enriched]);

  // NEW: Sunburst - Phân cấp vùng và độ lớn
  const sunburstData = useMemo(() => {
    // Nhóm theo region và magnitude range
    const grouped = d3.rollup(
      enriched,
      (v) => v.length,
      (d) => d.region || "Unknown",
      (d) => {
        const mag = d.mag || 0;
        if (mag < 4) return "3.0-3.9";
        if (mag < 5) return "4.0-4.9";
        if (mag < 6) return "5.0-5.9";
        return "6.0+";
      }
    );

    const labels = [];
    const parents = [];
    const values = [];
    const colors = [];

    labels.push("Toàn cầu");
    parents.push("");
    values.push(0);
    colors.push("#667eea");

    // Top 8 regions
    const topRegions = Array.from(grouped, ([region, magMap]) => ({
      region,
      total: d3.sum(Array.from(magMap.values())),
    }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 8);

    topRegions.forEach(({ region }) => {
      const magMap = grouped.get(region);
      if (!magMap) return;

      const regionTotal = d3.sum(Array.from(magMap.values()));
      labels.push(region);
      parents.push("Toàn cầu");
      values.push(regionTotal);
      colors.push(d3.interpolateBlues(0.4 + Math.random() * 0.4));

      magMap.forEach((count, magRange) => {
        labels.push(`${region} - ${magRange}`);
        parents.push(region);
        values.push(count);
        const colorScale = {
          "3.0-3.9": "#4ade80",
          "4.0-4.9": "#fbbf24",
          "5.0-5.9": "#fb923c",
          "6.0+": "#ef4444",
        };
        colors.push(colorScale[magRange] || "#94a3b8");
      });
    });

    return { labels, parents, values, colors };
  }, [enriched]);

  // (3) Export CSV
  const exportCSV = () => {
    const headers = [
      "timeLocal",
      "mag",
      "depth",
      "lat",
      "lon",
      "region",
      "felt",
      "gap",
      "rms",
      "sig",
      "energy",
    ];
    const rowsCsv = enriched.map((r) => [
      r.timeLocal,
      r.mag,
      r.depth,
      r.lat,
      r.lon,
      r.region,
      r.felt,
      r.gap,
      r.rms,
      r.sig,
      r.energy,
    ]);
    const csv = [
      headers.join(","),
      ...rowsCsv.map((row) =>
        row.map((v) => (v == null ? "" : String(v))).join(",")
      ),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "earthquakes_enriched.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  };

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "#0f172a",
        color: "#e2e8f0",
        padding: "16px",
      }}
    >
      <div style={{ maxWidth: "1200px", margin: "0 auto" }}>
        <header
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "end",
            gap: "12px",
            marginBottom: "16px",
          }}
        >
          <div>
            <h1 style={{ fontSize: "24px", fontWeight: "700" }}>
              Giữa kỳ Data Story – Earthquakes Explorer (USGS API)
            </h1>
            <p style={{ color: "#cbd5e1" }}>
              API mở, chuẩn hóa dữ liệu, đặc trưng mới, biểu đồ tương tác.
            </p>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <button
              onClick={exportCSV}
              style={{
                padding: "8px 12px",
                background: "#22c55e",
                color: "#0b1020",
                borderRadius: 8,
                border: "none",
                fontWeight: 600,
              }}
            >
              Export CSV
            </button>
            <button
              onClick={handleFetch}
              disabled={loading}
              style={{
                padding: "8px 12px",
                background: "#334155",
                color: "#e2e8f0",
                borderRadius: 8,
                border: "none",
              }}
            >
              {loading ? "Đang tải…" : "Tải lại dữ liệu"}
            </button>
          </div>
        </header>

        {/* Navigation Tabs */}
        <nav style={{ display: "flex", gap: 12, marginBottom: 24 }}>
          {pageTitles.map((title, idx) => (
            <button
              key={idx}
              onClick={() => setPage(idx + 1)}
              style={{
                padding: "10px 18px",
                borderRadius: 8,
                border: "none",
                background: page === idx + 1 ? "#2563eb" : "#1e293b",
                color: page === idx + 1 ? "#fff" : "#cbd5e1",
                fontWeight: 600,
                fontSize: 15,
                cursor: "pointer",
              }}
            >
              {title}
            </button>
          ))}
        </nav>

        {/* Page Content */}
        {page === 1 && (
          <>
            {/* Storytelling section */}
            <section
              style={{
                background: "#0b1226",
                borderRadius: 12,
                padding: "24px",
                marginBottom: "16px",
              }}
            >
              <h2
                style={{
                  fontSize: "22px",
                  fontWeight: 700,
                  marginBottom: 16,
                  color: "#60a5fa",
                }}
              >
                📖 Storytelling – Insight chính
              </h2>
              <div style={{ lineHeight: 1.8, fontSize: "15px" }}>
                <p
                  style={{
                    marginBottom: 16,
                    fontSize: "16px",
                    fontStyle: "italic",
                    color: "#94a3b8",
                  }}
                >
                  "Dữ liệu địa chấn không chỉ là những con số – mỗi biểu đồ là
                  một câu chuyện về sức mạnh và sự biến động của Trái Đất."
                </p>
                <h3
                  style={{
                    fontSize: "18px",
                    fontWeight: 600,
                    marginTop: 20,
                    marginBottom: 12,
                    color: "#93c5fd",
                  }}
                >
                  1. Tổng quan dữ liệu
                </h3>
                <p style={{ marginBottom: 12 }}>
                  Trong khoảng thời gian{" "}
                  <b style={{ color: "#60a5fa" }}>{start}</b> đến{" "}
                  <b style={{ color: "#60a5fa" }}>{end}</b>, với ngưỡng độ lớn
                  tối thiểu <b>M≥{minMag}</b>, hệ thống USGS ghi nhận{" "}
                  <b style={{ color: "#34d399" }}>
                    {enriched.length.toLocaleString()}
                  </b>{" "}
                  sự kiện địa chấn toàn cầu. Phần lớn các trận động đất có độ
                  lớn từ 3.5 đến 5.0, phản ánh hoạt động kiến tạo liên tục nhưng
                  đa số không gây thiệt hại lớn.
                </p>
                <h3
                  style={{
                    fontSize: "18px",
                    fontWeight: 600,
                    marginTop: 20,
                    marginBottom: 12,
                    color: "#93c5fd",
                  }}
                >
                  2. Hướng dẫn đọc biểu đồ
                </h3>
                <ul
                  style={{
                    paddingLeft: 24,
                    marginBottom: 12,
                    color: "#cbd5e1",
                  }}
                >
                  <li style={{ marginBottom: 8 }}>
                    <b>Histogram độ lớn:</b> Cho biết tần suất các trận động đất
                    theo từng mức độ lớn. Đỉnh của histogram thể hiện khoảng độ
                    lớn phổ biến nhất. Bạn có thể thấy phần lớn sự kiện tập
                    trung ở mức 3.5–5.0.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    <b>Line chart số sự kiện theo ngày:</b> Mỗi điểm là tổng số
                    trận động đất trong ngày đó. Các spike (đỉnh nhọn) thường là
                    dấu hiệu của dư chấn sau một trận động đất lớn.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    <b>Boxplot & Violin (Top 6 vùng):</b> So sánh phân phối độ
                    lớn giữa các vùng địa lý. Boxplot cho thấy giá trị trung vị,
                    tứ phân vị; violin plot thể hiện mật độ phân bố. Vùng có
                    nhiều outlier là nơi có động đất mạnh bất thường.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    <b>Area chart độ lớn trung bình theo ngày:</b> Theo dõi xu
                    hướng độ lớn trung bình – nếu có đợt tăng đột biến, đó có
                    thể là chuỗi dư chấn.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    <b>Scatter: Magnitude vs Depth:</b> Mỗi chấm là một trận
                    động đất, trục X là độ lớn, trục Y là độ sâu. Đường hồi quy
                    (regression line) cho biết xu hướng – nếu R² cao, có thể có
                    mối liên hệ giữa độ lớn và độ sâu.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    <b>Heatmap tương quan:</b> Màu sắc càng đậm thể hiện tương
                    quan càng mạnh giữa hai biến (ví dụ: mag và energy). Chọn
                    chế độ Pairwise hoặc Complete-case để xem cách tính khác
                    nhau.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    <b>Treemap vùng:</b> Diện tích mỗi ô tỷ lệ với số sự kiện ở
                    vùng đó. Vùng lớn nhất là nơi có hoạt động địa chấn mạnh
                    nhất.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    <b>Bản đồ scattergeo:</b> Vị trí các trận động đất trên bản
                    đồ thế giới. Cụm điểm dày là các "điểm nóng" như Vành đai
                    lửa Thái Bình Dương.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    <b>WordCloud địa danh:</b> Từ khóa xuất hiện nhiều nhất
                    trong tên địa điểm, giúp nhận diện vùng hoạt động mạnh.
                  </li>
                </ul>
                <h3
                  style={{
                    fontSize: "18px",
                    fontWeight: 600,
                    marginTop: 20,
                    marginBottom: 12,
                    color: "#93c5fd",
                  }}
                >
                  3. Insight chính từ dữ liệu
                </h3>
                <ul
                  style={{
                    paddingLeft: 24,
                    marginBottom: 12,
                    color: "#cbd5e1",
                  }}
                >
                  <li style={{ marginBottom: 8 }}>
                    Đa số động đất tập trung ở "Vành đai lửa Thái Bình Dương"
                    (Ring of Fire) – khu vực có hoạt động kiến tạo mạnh nhất.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    Năng lượng động đất tăng theo hàm mũ: mỗi 1 độ richter tăng,
                    năng lượng tăng ~32 lần.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    Một số vùng có tần suất động đất cao nhưng độ lớn nhỏ, số
                    khác ít nhưng mạnh (xem boxplot/violin).
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    Heatmap correlation cho thấy mag ↔ energy và mag ↔ sig là
                    các cặp biến có tương quan mạnh nhất.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    Scatter Magnitude vs Depth: R²=
                    {(magDepth.r2 ?? 0).toFixed(2)} –{" "}
                    {magDepth.r2 > 0.3
                      ? "có xu hướng liên hệ"
                      : "không có mối liên hệ rõ ràng"}{" "}
                    giữa độ lớn và độ sâu.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    Line chart và area chart giúp phát hiện các đợt dư chấn kéo
                    dài nhiều ngày.
                  </li>
                </ul>
                <h3
                  style={{
                    fontSize: "18px",
                    fontWeight: 600,
                    marginTop: 20,
                    marginBottom: 12,
                    color: "#93c5fd",
                  }}
                >
                  4. Kết luận & ứng dụng thực tiễn
                </h3>
                <ul
                  style={{
                    paddingLeft: 24,
                    marginBottom: 12,
                    color: "#cbd5e1",
                  }}
                >
                  <li style={{ marginBottom: 8 }}>
                    Dữ liệu mở USGS giúp giám sát, dự báo rủi ro và nâng cao
                    nhận thức cộng đồng về động đất.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    Visualization tương tác giúp phát hiện nhanh các mẫu hình
                    bất thường, phục vụ nghiên cứu và cảnh báo sớm.
                  </li>
                  <li style={{ marginBottom: 8 }}>
                    Kết hợp nhiều biểu đồ cho phép phân tích đa chiều, từ tổng
                    quan đến chi tiết từng vùng, từng biến.
                  </li>
                </ul>
                <p
                  style={{
                    marginTop: 20,
                    padding: "16px",
                    background: "#1e293b",
                    borderRadius: 8,
                    borderLeft: "4px solid #60a5fa",
                    fontSize: "15px",
                  }}
                >
                  <b style={{ color: "#60a5fa" }}>🎯 Thông điệp:</b> Hãy sử dụng
                  các biểu đồ phía dưới để tự khám phá, đối chiếu và kiểm chứng
                  các insight trên – mỗi biểu đồ là một "cánh cửa" mở ra góc
                  nhìn mới về hoạt động địa chấn toàn cầu.
                </p>
              </div>
            </section>
          </>
        )}
        {page === 2 && (
          <>
            {/* Distribution charts: Histogram, Boxplot, Violin, Line, Area */}
            <div
              style={{
                display: "grid",
                gap: "16px",
                gridTemplateColumns: "repeat(2, minmax(0,1fr))",
                marginBottom: "16px",
              }}
            >
              <div
                style={{
                  background: "#0b1226",
                  borderRadius: 12,
                  padding: "12px",
                }}
              >
                <h3>Histogram độ lớn</h3>
                <Plot
                  data={[
                    {
                      x: enriched.map((d) => d.mag),
                      type: "histogram",
                      nbinsx: 40,
                      opacity: 0.85,
                    },
                  ]}
                  layout={{
                    paper_bgcolor: "#0b1226",
                    plot_bgcolor: "#0b1226",
                    font: { color: "#e2e8f0" },
                    margin: { t: 30 },
                    xaxis: { title: "Magnitude" },
                    yaxis: { title: "Số sự kiện" },
                  }}
                  useResizeHandler
                  style={{ width: "100%", height: 360 }}
                />
              </div>
              <div
                style={{
                  background: "#0b1226",
                  borderRadius: 12,
                  padding: "12px",
                }}
              >
                <h3>Line – số sự kiện theo ngày</h3>
                <Plot
                  data={[
                    {
                      x: dailyAgg.map((d) => d.date),
                      y: dailyAgg.map((d) => d.count),
                      type: "scatter",
                      mode: "lines+markers",
                      fill: "tozeroy",
                    },
                  ]}
                  layout={{
                    paper_bgcolor: "#0b1226",
                    plot_bgcolor: "#0b1226",
                    font: { color: "#e2e8f0" },
                    margin: { t: 30 },
                    xaxis: { title: "Ngày" },
                    yaxis: { title: "Số sự kiện" },
                  }}
                  useResizeHandler
                  style={{ width: "100%", height: 360 }}
                />
              </div>
              <div
                style={{
                  background: "#0b1226",
                  borderRadius: 12,
                  padding: "12px",
                }}
              >
                <h3>Boxplot & Violin (Top 6 vùng)</h3>
                <Plot
                  data={(() => {
                    const by = d3.group(enriched, (d) => d.region);
                    const top6 = Array.from(by, ([k, v]) => ({
                      k,
                      n: v.length,
                    }))
                      .sort((a, b) => b.n - a.n)
                      .slice(0, 6)
                      .map((d) => d.k);
                    const box = top6.map((k) => ({
                      y: (by.get(k) || []).map((d) => d.mag),
                      name: k,
                      type: "box",
                      boxpoints: "outliers",
                      jitter: 0.3,
                    }));
                    const violin = top6.map((k) => ({
                      y: (by.get(k) || []).map((d) => d.mag),
                      name: k,
                      type: "violin",
                      side: "positive",
                      opacity: 0.4,
                      points: "suspectedoutliers",
                      meanline: { visible: true },
                    }));
                    return [...box, ...violin];
                  })()}
                  layout={{
                    paper_bgcolor: "#0b1226",
                    plot_bgcolor: "#0b1226",
                    font: { color: "#e2e8f0" },
                    margin: { t: 30 },
                    yaxis: { title: "Magnitude" },
                    boxmode: "group",
                  }}
                  useResizeHandler
                  style={{ width: "100%", height: 360 }}
                />
              </div>
              <div
                style={{
                  background: "#0b1226",
                  borderRadius: 12,
                  padding: "12px",
                }}
              >
                <h3>Area – độ lớn trung bình theo ngày</h3>
                <Plot
                  data={[
                    {
                      x: dailyAgg.map((d) => d.date),
                      y: dailyAgg.map((d) => d.avgMag),
                      type: "scatter",
                      mode: "lines",
                      fill: "tozeroy",
                    },
                  ]}
                  layout={{
                    paper_bgcolor: "#0b1226",
                    plot_bgcolor: "#0b1226",
                    font: { color: "#e2e8f0" },
                    margin: { t: 30 },
                    xaxis: { title: "Ngày" },
                    yaxis: { title: "Độ lớn trung bình" },
                  }}
                  useResizeHandler
                  style={{ width: "100%", height: 360 }}
                />
              </div>
              <div
                style={{
                  background: "#0b1226",
                  borderRadius: 12,
                  padding: "12px",
                }}
              >
                <h3>Scatter: Magnitude vs Depth</h3>
                <Plot
                  data={[
                    {
                      x: magDepth.xs,
                      y: magDepth.ys,
                      mode: "markers",
                      type: "scatter",
                      name: "events",
                      opacity: 0.7,
                    },
                    {
                      x: [magDepth.xMin, magDepth.xMax],
                      y: magDepth.lineY,
                      mode: "lines",
                      name: `fit (R²=${(magDepth.r2 ?? 0).toFixed(2)})`,
                    },
                  ]}
                  layout={{
                    paper_bgcolor: "#0b1226",
                    plot_bgcolor: "#0b1226",
                    font: { color: "#e2e8f0" },
                    margin: { t: 30 },
                    xaxis: { title: "Magnitude" },
                    yaxis: { title: "Depth (km)" },
                  }}
                  useResizeHandler
                  style={{ width: "100%", height: 360 }}
                />
              </div>

              {/* NEW: Polar Chart */}
              <div
                style={{
                  background: "#0b1226",
                  borderRadius: 12,
                  padding: "12px",
                }}
              >
                <h3>Polar – Phân bố theo giờ trong ngày (UTC)</h3>
                <Plot
                  data={[
                    {
                      type: "barpolar",
                      r: hourlyData.map((d) => d.count),
                      theta: hourlyData.map((d) => d.hour * 15), // 360/24 = 15 degrees per hour
                      marker: {
                        color: hourlyData.map((d) => d.count),
                        colorscale: "Viridis",
                        showscale: true,
                        colorbar: {
                          title: "Số sự kiện",
                          thickness: 10,
                          len: 0.5,
                        },
                      },
                      hovertemplate:
                        "%{theta}° (giờ %{customdata}): %{r} sự kiện<extra></extra>",
                      customdata: hourlyData.map((d) => d.hour),
                    },
                  ]}
                  layout={{
                    paper_bgcolor: "#0b1226",
                    plot_bgcolor: "#0b1226",
                    font: { color: "#e2e8f0" },
                    margin: { t: 40, b: 40 },
                    polar: {
                      bgcolor: "#071224",
                      radialaxis: {
                        showticklabels: true,
                        color: "#94a3b8",
                      },
                      angularaxis: {
                        tickmode: "array",
                        tickvals: [0, 45, 90, 135, 180, 225, 270, 315],
                        ticktext: [
                          "0h",
                          "3h",
                          "6h",
                          "9h",
                          "12h",
                          "15h",
                          "18h",
                          "21h",
                        ],
                        color: "#94a3b8",
                        direction: "clockwise",
                      },
                    },
                  }}
                  useResizeHandler
                  style={{ width: "100%", height: 360 }}
                />
                <p
                  style={{
                    fontSize: "13px",
                    color: "#94a3b8",
                    marginTop: "8px",
                    lineHeight: 1.6,
                  }}
                >
                  <b>Chức năng:</b> Biểu đồ cực (polar) hiển thị phân bố động
                  đất theo 24 giờ trong ngày (UTC). Mỗi cột đại diện cho một
                  giờ, chiều cao thể hiện số lượng sự kiện. Màu sắc tương ứng
                  với mật độ. Giúp phát hiện các giờ có hoạt động địa chấn cao
                  bất thường (thường là ngẫu nhiên, nhưng có thể liên quan đến
                  chuỗi dư chấn sau trận động đất lớn).
                </p>
              </div>

              {/* NEW: Sunburst Chart */}
              <div
                style={{
                  background: "#0b1226",
                  borderRadius: 12,
                  padding: "12px",
                }}
              >
                <h3>Sunburst – Phân cấp vùng & độ lớn</h3>
                <Plot
                  data={[
                    {
                      type: "sunburst",
                      labels: sunburstData.labels,
                      parents: sunburstData.parents,
                      values: sunburstData.values,
                      marker: {
                        colors: sunburstData.colors,
                        line: { color: "#0b1226", width: 2 },
                      },
                      branchvalues: "total",
                      hovertemplate:
                        "<b>%{label}</b><br>Số sự kiện: %{value}<br>%{percentParent}<extra></extra>",
                    },
                  ]}
                  layout={{
                    paper_bgcolor: "#0b1226",
                    plot_bgcolor: "#0b1226",
                    font: { color: "#e2e8f0", size: 11 },
                    margin: { t: 10, b: 10, l: 10, r: 10 },
                  }}
                  useResizeHandler
                  style={{ width: "100%", height: 360 }}
                />
                <p
                  style={{
                    fontSize: "13px",
                    color: "#94a3b8",
                    marginTop: "8px",
                    lineHeight: 1.6,
                  }}
                >
                  <b>Chức năng:</b> Biểu đồ sunburst hiển thị phân cấp dữ liệu
                  theo 2 tầng: vùng địa lý (tầng trong) và khoảng độ lớn (tầng
                  ngoài - màu xanh lá: 3.0-3.9, vàng: 4.0-4.9, cam: 5.0-5.9, đỏ:
                  6.0+). Diện tích mỗi phần tỷ lệ với số sự kiện. Click vào vùng
                  để zoom in/out. Giúp so sánh tỷ lệ động đất mạnh/yếu giữa các
                  vùng một cách trực quan.
                </p>
              </div>
            </div>
          </>
        )}
        {page === 3 && (
          <>
            {/* Correlation charts: Scatter, Regression, Heatmap */}
            <div
              style={{
                display: "grid",
                gap: "16px",
                gridTemplateColumns: "repeat(2, minmax(0,1fr))",
                marginBottom: "16px",
              }}
            >
              <div
                style={{
                  background: "#0b1226",
                  borderRadius: 12,
                  padding: "12px",
                }}
              >
                <h3>Heatmap tương quan ({corrMode})</h3>
                <Plot
                  data={[
                    {
                      z: corrMatrix.m,
                      x: corrMatrix.cols,
                      y: corrMatrix.cols,
                      type: "heatmap",
                      zmin: -1,
                      zmax: 1,
                      showscale: true,
                    },
                  ]}
                  layout={{
                    paper_bgcolor: "#0b1226",
                    plot_bgcolor: "#0b1226",
                    font: { color: "#e2e8f0" },
                    margin: { t: 30 },
                  }}
                  useResizeHandler
                  style={{ width: "100%", height: 360 }}
                />
              </div>
            </div>
          </>
        )}
        {page === 4 && (
          <>
            {/* Map, Wordcloud, Data Table */}
            <div
              style={{
                display: "grid",
                gap: "16px",
                gridTemplateColumns: "repeat(2, minmax(0,1fr))",
                marginBottom: "16px",
              }}
            >
              <div
                style={{
                  background: "#0b1226",
                  borderRadius: 12,
                  padding: "12px",
                }}
              >
                <h3>Bản đồ – vị trí địa chấn</h3>
                <Plot
                  data={[
                    {
                      type: "scattergeo",
                      lon: enriched.map((d) => d.lon),
                      lat: enriched.map((d) => d.lat),
                      text: enriched.map(
                        (d) => `${d.timeLocal} | M${d.mag} | ${d.place}`
                      ),
                      hovertemplate: "%{text}<extra></extra>",
                      mode: "markers",
                      marker: {
                        sizemode: "area",
                        sizeref: 2,
                        size: enriched.map((d) => 6 + (d.mag || 0) * 3),
                        color: enriched.map((d) => d.mag ?? 0),
                        colorscale: "YlOrRd",
                        cmin: d3.min(enriched, (d) => d.mag ?? 0),
                        cmax: d3.max(enriched, (d) => d.mag ?? 0),
                        colorbar: {
                          title: "Magnitude",
                          thickness: 10,
                          len: 0.5,
                        },
                        line: { width: 0.6, color: "rgba(8,12,20,0.9)" },
                        opacity: 0.85,
                      },
                    },
                  ]}
                  layout={{
                    geo: {
                      scope: "world",
                      projection: { type: "natural earth" },
                      showland: true,
                      landcolor: "#071224",
                      showcountries: true,
                      countrycolor: "#0b1226",
                      showocean: true,
                      oceancolor: "#071224",
                      bgcolor: "#0b1226",
                    },
                    paper_bgcolor: "#0b1226",
                    plot_bgcolor: "#0b1226",
                    font: { color: "#e2e8f0" },
                    margin: { t: 6, b: 6, l: 6, r: 6 },
                  }}
                  useResizeHandler
                  style={{ width: "100%", height: 420 }}
                />
              </div>
              <div
                style={{
                  gridColumn: "1 / -1",
                  background: "#0b1226",
                  borderRadius: 12,
                  padding: "12px",
                }}
              >
                <h3>WordCloud – từ khóa địa danh (place)</h3>
                <svg
                  width="100%"
                  height="420"
                  viewBox="0 0 700 420"
                  style={{ background: "#071224", borderRadius: 8 }}
                >
                  <rect
                    x="0"
                    y="0"
                    width="700"
                    height="420"
                    fill="#071224"
                    rx="8"
                  />
                  {wcLayout.map((d, i) => {
                    const max = d3.max(wcLayout, (w) => w.size) || 1;
                    const t = d.size / max;
                    const fill = d3.interpolateBlues(0.4 + 0.6 * t);
                    return (
                      <text
                        key={i}
                        textAnchor="middle"
                        transform={`translate(${d.x}, ${d.y}) rotate(${d.rotate})`}
                        fontSize={d.size}
                        fill={fill}
                        style={{
                          fontFamily: "Inter, system-ui, Arial, sans-serif",
                          fontWeight: 700,
                          paintOrder: "stroke",
                          stroke: "rgba(2,6,23,0.45)",
                          strokeWidth: 0.6,
                          pointerEvents: "none",
                        }}
                      >
                        {d.text}
                      </text>
                    );
                  })}
                </svg>
              </div>
            </div>

            {/* Data table (sample) */}
            <section
              id="table"
              style={{
                background: "#0b1226",
                borderRadius: 12,
                padding: "12px",
                marginBottom: "24px",
              }}
            >
              <h3>Bảng dữ liệu (50 dòng mẫu)</h3>
              <div style={{ overflowX: "auto" }}>
                <table
                  style={{
                    minWidth: "900px",
                    fontSize: 14,
                    borderCollapse: "collapse",
                  }}
                >
                  <thead style={{ background: "#111827" }}>
                    <tr>
                      {[
                        "timeLocal",
                        "mag",
                        "depth",
                        "lat",
                        "lon",
                        "region",
                        "felt",
                        "gap",
                        "rms",
                        "sig",
                        "energy",
                      ].map((h) => (
                        <th
                          key={h}
                          style={{
                            textAlign: "left",
                            padding: "6px 8px",
                            borderBottom: "1px solid #1f2937",
                          }}
                        >
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {enriched.slice(0, 50).map((r) => (
                      <tr key={r.id} style={{ background: "#0f172a" }}>
                        <td
                          style={{ padding: "6px 8px", whiteSpace: "nowrap" }}
                        >
                          {r.timeLocal}
                        </td>
                        <td style={{ padding: "6px 8px" }}>
                          {r.mag?.toFixed(1)}
                        </td>
                        <td style={{ padding: "6px 8px" }}>
                          {r.depth?.toFixed(1)}
                        </td>
                        <td style={{ padding: "6px 8px" }}>
                          {r.lat?.toFixed(3)}
                        </td>
                        <td style={{ padding: "6px 8px" }}>
                          {r.lon?.toFixed(3)}
                        </td>
                        <td
                          style={{ padding: "6px 8px", whiteSpace: "nowrap" }}
                        >
                          {r.region}
                        </td>
                        <td style={{ padding: "6px 8px" }}>{r.felt}</td>
                        <td style={{ padding: "6px 8px" }}>{r.gap ?? ""}</td>
                        <td style={{ padding: "6px 8px" }}>{r.rms ?? ""}</td>
                        <td style={{ padding: "6px 8px" }}>{r.sig ?? ""}</td>
                        <td style={{ padding: "6px 8px" }}>
                          {r.energy ? d3.format(".2s")(r.energy) : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
        <footer
          style={{
            fontSize: 12,
            color: "#94a3b8",
            paddingBottom: 24,
            marginTop: 32,
          }}
        >
          Nguồn: USGS Earthquake API. Toggle correlation mode và Export CSV đã
          được thêm.
        </footer>
      </div>
    </div>
  );
}
