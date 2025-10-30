# ✅ HƯỚNG DẪN NỘP BÀI - EARTHQUAKES EXPLORER

## 📁 CẤU TRÚC PROJECT (ĐÃ TỐI ƯU)

```
earthquakes-explorer-vite/
│
├── MO-WEB.html          ← [NHÁY ĐÚP VÀO ĐÂY] để mở trang web
├── index.html           ← Entry point (dev)
├── README.md            ← Hướng dẫn
├── package.json         ← Dependencies
│
├── src/
│   ├── App.jsx          ← Code chính (React component)
│   └── main.jsx         ← Entry point
│
├── dist/                ← Build production (đã có sẵn)
└── vite.config.js       ← Config Vite

```

---

## 🎯 CÁCH MỞ TRANG WEB (CHO THẦY)

### **Bước 1:** Mở PowerShell/Terminal trong thư mục project

### **Bước 2:** Chạy lệnh

```bash
npm run dev
```

### **Bước 3:** Nháy đúp vào file `MO-WEB.html`

→ **Trang web tự động mở!**

---

## 📝 GHI CHÚ QUAN TRỌNG

**Tại sao cần chạy `npm run dev`?**

- Đây là ứng dụng React (SPA - Single Page Application)
- Cần HTTP server để chạy (Chrome chặn ES modules qua file://)
- File `MO-WEB.html` sẽ tự động:
  - Tìm server đang chạy
  - Mở trang web
  - Hướng dẫn nếu server chưa chạy

---

## 📊 TÍNH NĂNG ĐÃ CÀI

✅ **Trang 1:** Storytelling & Insights  
✅ **Trang 2:** 7 biểu đồ phân phối

- Histogram, Line, Boxplot, Violin, Area, Scatter
- **Polar** (phân bố theo giờ trong ngày)
- **Sunburst** (phân cấp vùng & độ lớn)
  ✅ **Trang 3:** Heatmap tương quan  
  ✅ **Trang 4:** Bản đồ, WordCloud, Bảng dữ liệu  
  ✅ **Export CSV** - Xuất dữ liệu

---

## 🔧 NẾU GẶP LỖI

### Lỗi: "npm không được nhận dạng"

→ Cài Node.js: https://nodejs.org/

### Lỗi: "module not found"

→ Chạy: `npm install`

### Trang trắng khi mở

→ Đảm bảo đã chạy `npm run dev` trước

---

## 📦 NỘP FILE CHO THẦY

Nén thư mục này (zip) và nộp, bao gồm:

- ✅ `MO-WEB.html` (file chính)
- ✅ `src/` (source code)
- ✅ `package.json`
- ✅ `README.md`
- ❌ Không cần `node_modules` (thầy sẽ chạy `npm install`)

---

**Sinh viên:** NamPT29  
**Repo:** https://github.com/NamPT29/earthquakes-explorer-vite
