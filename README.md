# Earthquakes Explorer (USGS) — Vite + React

## Chạy trong VSCode
1. Cài Node.js (>=18).
2. Mở thư mục dự án này trong VSCode.
3. Chạy:
   ```bash
   npm install
   npm run dev
   ```
4. Mở địa chỉ hiển thị trên console (thường là http://localhost:5173).

## Tính năng
- Lọc theo ngày, min magnitude, limit.
- Chuẩn hóa & đặc trưng mới: `energy`, `region`, `date`, `hour`.
- Biểu đồ tương tác: Histogram, Line/Area, Box+Violin, Scatter+regression (R²), Heatmap tương quan, Treemap, Bản đồ, WordCloud (SVG).
- **(2)** Toggle **Correlation mode**: *pairwise* vs *complete-case*.
- **(3)** **Export CSV** dữ liệu đã chuẩn hóa/enriched.
