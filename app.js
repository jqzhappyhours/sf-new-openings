const PAGE_SIZE = 12;

let allPlaces = [];
let activeCategory = "all";
let activeCuisine = "all";
let newOnly = false;
let searchTerm = "";
let visibleCount = PAGE_SIZE;
let popularIds = new Set();
let map = null;
let markers = [];

const grid = document.getElementById("grid");
const strip = document.getElementById("strip");
const mapEl = document.getElementById("map");
const emptyMsg = document.getElementById("empty");
const searchInput = document.getElementById("search");
const cuisineSelect = document.getElementById("cuisine");
const newOnlyBtn = document.getElementById("newOnly");
const filterButtons = document.querySelectorAll(".category-tile");
const lastUpdatedEl = document.getElementById("lastUpdated");
const loadMoreBtn = document.getElementById("loadMore");

const CATEGORY_LABELS = {
  restaurant: "Restaurant",
  coffee: "Coffee Shop",
  bakery: "Bakery",
};

const CATEGORY_COLORS = {
  restaurant: "#b8704f",
  coffee: "#7a5340",
  bakery: "#d4a04a",
};

const CATEGORY_ICONS = {
  restaurant: "utensils",
  coffee: "cup",
  bakery: "croissant",
};

// Line icons (24x24, stroked with currentColor). Elements with a data-icon
// attribute in index.html get filled in from here on load.
const ICONS = {
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>',
  utensils: '<path d="M7 3v18M4.5 3v5a2.5 2.5 0 0 0 5 0V3"/><path d="M17.5 21V3c-2 1.2-3.2 4-3.2 7.5h3.2"/>',
  cup: '<path d="M4 9.5h12v4.5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5V9.5z"/><path d="M16 11h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 3.5c0 1.2 1 1.6 1 2.8M12 3.5c0 1.2 1 1.6 1 2.8"/>',
  croissant: '<path d="M12 7c3.6 0 6.6 2.6 8 6.6-1.5 1-3.6 1-5 0L12 9l-3 4.6c-1.4 1-3.5 1-5 0C5.4 9.6 8.4 7 12 7z"/><path d="M7.6 9.3l1.6 3.4M16.4 9.3l-1.6 3.4"/>',
  pin: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
};

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
}

document.querySelectorAll("[data-icon]").forEach((el) => {
  el.innerHTML = icon(el.dataset.icon);
});

// "New Opening" = opened within this many days. Also drives the
// "New this month" filter chip.
const NEW_OPENING_DAYS = 30;
// "Popular" = the N places with the most Google reviews (among those rated
// at least POPULAR_MIN_RATING). Rating alone doesn't work: brand-new places
// often have a perfect 5.0 from a handful of reviews.
const POPULAR_COUNT = 5;
const POPULAR_MIN_RATING = 4.5;

function websiteLabel(url) {
  return url.includes("instagram.com") ? "Instagram" : "Website";
}

const DATE_FORMAT_OPTIONS = { month: "short", day: "numeric", year: "numeric" };

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  return d.toLocaleDateString("en-US", DATE_FORMAT_OPTIONS);
}

function formatShortDate(iso) {
  if (!iso) return "";
  return new Date(iso + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// created_at/enriched_at are full timestamptz values (already carry an
// offset), unlike open_date which is a bare date — don't append T00:00:00.
function formatTimestamp(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("en-US", DATE_FORMAT_OPTIONS);
}

function isNewOpening(p) {
  if (!p.openDate) return false;
  const days = (Date.now() - new Date(p.openDate + "T00:00:00").getTime()) / 86400000;
  return days <= NEW_OPENING_DAYS;
}

function computePopular() {
  const ranked = allPlaces
    .filter((p) => p.rating >= POPULAR_MIN_RATING && p.userRatingCount)
    .sort((a, b) => b.userRatingCount - a.userRatingCount)
    .slice(0, POPULAR_COUNT);
  popularIds = new Set(ranked.map((p) => p.id));
}

function getFiltered() {
  const term = searchTerm.trim().toLowerCase();

  const filtered = allPlaces.filter((p) => {
    const matchesCategory = activeCategory === "all" || p.category === activeCategory;
    const matchesCuisine = activeCuisine === "all" || p.cuisine === activeCuisine;
    const matchesNew = !newOnly || isNewOpening(p);
    const matchesSearch =
      !term ||
      p.name.toLowerCase().includes(term) ||
      (p.cuisine || "").toLowerCase().includes(term) ||
      (p.neighborhood || "").toLowerCase().includes(term);
    return matchesCategory && matchesCuisine && matchesNew && matchesSearch;
  });

  filtered.sort((a, b) => (b.openDate || "").localeCompare(a.openDate || ""));
  return filtered;
}

// Cuisine options are built from the data (it's free text, and the weekly
// scan adds new values) and scoped to the active category. If the selected
// cuisine doesn't exist in the new category, fall back to "all" rather than
// leaving the grid empty.
function renderCuisineOptions() {
  const counts = {};
  for (const p of allPlaces) {
    if (!p.cuisine) continue;
    if (activeCategory !== "all" && p.category !== activeCategory) continue;
    counts[p.cuisine] = (counts[p.cuisine] || 0) + 1;
  }

  if (activeCuisine !== "all" && !counts[activeCuisine]) {
    activeCuisine = "all";
  }

  cuisineSelect.innerHTML = '<option value="all">All cuisines</option>';
  for (const cuisine of Object.keys(counts).sort((a, b) => a.localeCompare(b))) {
    const option = document.createElement("option");
    option.value = cuisine;
    option.textContent = `${cuisine} (${counts[cuisine]})`;
    cuisineSelect.appendChild(option);
  }
  cuisineSelect.value = activeCuisine;
}

function handleImageError(img) {
  const placeholder = document.createElement("div");
  placeholder.className = `card-image-placeholder ${img.dataset.category}`;
  img.replaceWith(placeholder);
}
window.handleImageError = handleImageError;

function placeImage(p) {
  return p.image
    ? `<img src="${p.image}" alt="${p.name}" data-category="${p.category}" loading="lazy" onerror="handleImageError(this)">`
    : `<div class="card-image-placeholder ${p.category}"></div>`;
}

function renderList(filtered) {
  grid.innerHTML = "";

  for (const p of filtered) {
    const badges = [
      isNewOpening(p) ? '<span class="badge badge-new">✦ New Opening</span>' : "",
      popularIds.has(p.id) ? '<span class="badge badge-popular">★ Popular</span>' : "",
    ].join("");

    const card = document.createElement("article");
    card.className = "card";
    card.innerHTML = `
      <a class="card-image" href="detail.html?id=${p.id}">
        ${placeImage(p)}
        ${badges ? `<span class="card-badges">${badges}</span>` : ""}
        <span class="cat-badge ${p.category}">${icon(CATEGORY_ICONS[p.category])}${CATEGORY_LABELS[p.category] || p.category}</span>
      </a>
      <div class="card-body">
        <div class="card-title-row">
          <h3><a href="detail.html?id=${p.id}">${p.name}</a></h3>
          ${p.rating != null ? `<span class="rating"><span class="star">★</span> ${p.rating.toFixed(1)}</span>` : ""}
        </div>
        ${p.neighborhood ? `<div class="card-meta">${icon("pin")}${p.neighborhood}</div>` : ""}
        <p class="description">${p.description || ""}</p>
        ${p.cuisine ? `<div class="card-chips"><span class="tag-chip">${p.cuisine}</span></div>` : ""}
        <div class="card-footer">
          <span>${formatDate(p.openDate)}</span>
          <div class="card-links">
            ${p.website ? `<a href="${p.website}" target="_blank" rel="noopener">${websiteLabel(p.website)} →</a>` : ""}
            ${p.source ? `<a href="${p.source}" target="_blank" rel="noopener">Source →</a>` : ""}
          </div>
        </div>
      </div>
    `;
    grid.appendChild(card);
  }
}

// The 4 most recent openings, regardless of the active filters.
function renderStrip() {
  const recent = [...allPlaces]
    .sort((a, b) => (b.openDate || "").localeCompare(a.openDate || ""))
    .slice(0, 4);

  strip.innerHTML = recent
    .map(
      (p) => `
      <a class="strip-card" href="detail.html?id=${p.id}">
        <div class="strip-image">
          ${placeImage(p)}
          <span class="date-badge">${formatShortDate(p.openDate)}</span>
        </div>
        <div class="strip-body">
          <h3>${p.name}</h3>
          <span class="strip-meta">${[CATEGORY_LABELS[p.category], p.neighborhood].filter(Boolean).join(" · ")}</span>
        </div>
      </a>
    `
    )
    .join("");
}

function addLegend() {
  const legend = L.control({ position: "bottomright" });
  legend.onAdd = () => {
    const div = L.DomUtil.create("div", "map-legend");
    div.innerHTML = Object.entries(CATEGORY_LABELS)
      .map(
        ([key, label]) =>
          `<span class="legend-item"><span class="legend-swatch" style="background:${CATEGORY_COLORS[key]}"></span>${label}</span>`
      )
      .join("");
    L.DomEvent.disableClickPropagation(div);
    return div;
  };
  legend.addTo(map);
}

function initMap() {
  if (map) return;
  map = L.map(mapEl, { scrollWheelZoom: false }).setView([37.7699, -122.4269], 13);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
  }).addTo(map);
  addLegend();
}

function renderMap(filtered) {
  initMap();

  markers.forEach((m) => map.removeLayer(m));
  markers = [];

  const withCoords = filtered.filter((p) => typeof p.lat === "number" && typeof p.lng === "number");

  for (const p of withCoords) {
    const color = CATEGORY_COLORS[p.category] || "#4b3025";
    const pinIcon = L.divIcon({
      className: "map-pin",
      html: `<span style="background:${color}"></span>`,
      iconSize: [18, 18],
      iconAnchor: [9, 9],
    });
    const marker = L.marker([p.lat, p.lng], { icon: pinIcon }).addTo(map);
    marker.bindPopup(`
      <strong>${p.name}</strong><br>
      <span>${CATEGORY_LABELS[p.category] || p.category} · ${p.neighborhood || ""}</span>
      <p>${p.description || ""}</p>
      <a href="detail.html?id=${p.id}">Details →</a>
      ${p.website ? `<a href="${p.website}" target="_blank" rel="noopener">${websiteLabel(p.website)} →</a> ` : ""}
      ${p.source ? `<a href="${p.source}" target="_blank" rel="noopener">Source →</a>` : ""}
    `);
    markers.push(marker);
  }

  if (withCoords.length > 0) {
    const bounds = L.latLngBounds(withCoords.map((p) => [p.lat, p.lng]));
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 16 });
  }

}

function renderLoadMore(filtered) {
  const remaining = filtered.length - visibleCount;
  if (remaining <= 0) {
    loadMoreBtn.hidden = true;
    return;
  }
  loadMoreBtn.hidden = false;
  loadMoreBtn.textContent = `Load more (${remaining} left)`;
}

function render() {
  const filtered = getFiltered();
  emptyMsg.hidden = filtered.length > 0;
  renderMap(filtered);
  renderList(filtered.slice(0, visibleCount));
  renderLoadMore(filtered);
}

function setNewOnly(value) {
  newOnly = value;
  newOnlyBtn.setAttribute("aria-pressed", String(value));
  visibleCount = PAGE_SIZE;
  render();
}

function scrollToResults() {
  document.getElementById("discover").scrollIntoView({ behavior: "smooth" });
}

filterButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    filterButtons.forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    activeCategory = btn.dataset.category;
    visibleCount = PAGE_SIZE;
    renderCuisineOptions();
    render();
  });
});

cuisineSelect.addEventListener("change", (e) => {
  activeCuisine = e.target.value;
  visibleCount = PAGE_SIZE;
  render();
});

newOnlyBtn.addEventListener("click", () => setNewOnly(!newOnly));

document.getElementById("viewAllNew").addEventListener("click", () => {
  setNewOnly(true);
  scrollToResults();
});

searchInput.addEventListener("input", (e) => {
  searchTerm = e.target.value;
  visibleCount = PAGE_SIZE;
  render();
});

loadMoreBtn.addEventListener("click", () => {
  visibleCount += PAGE_SIZE;
  render();
});

// Search filters live as you type; submitting (Enter or the coral button)
// just jumps down to the results.
document.getElementById("searchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  scrollToResults();
});

document.getElementById("navSearch").addEventListener("click", () => {
  window.scrollTo({ top: 0, behavior: "smooth" });
  searchInput.focus({ preventScroll: true });
});

function rowToPlace(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    cuisine: row.cuisine,
    neighborhood: row.neighborhood,
    description: row.description,
    openDate: row.open_date,
    source: row.source,
    lat: row.lat,
    lng: row.lng,
    website: row.website,
    image: row.image,
    rating: row.rating,
    userRatingCount: row.user_rating_count,
    createdAt: row.created_at,
    enrichedAt: row.enriched_at,
  };
}

const db = window.supabase.createClient(window.SUPABASE_URL, window.SUPABASE_ANON_KEY);

db.from("places")
  .select("*")
  .order("open_date", { ascending: false })
  .then(({ data, error }) => {
    if (error) throw error;
    allPlaces = (data || []).map(rowToPlace);
    // "Last updated" reflects when data actually changed in the DB (a place
    // was added by the weekly scan, or enriched with photos/reviews) — not
    // openDate, which is the restaurant's own opening date and says nothing
    // about data freshness.
    const latestRefresh = allPlaces.reduce((max, p) => {
      return [p.createdAt, p.enrichedAt].filter(Boolean).reduce((m, d) => (d > m ? d : m), max);
    }, "");
    if (latestRefresh) {
      lastUpdatedEl.textContent = `Last updated ${formatTimestamp(latestRefresh)}`;
    }
    computePopular();
    renderStrip();
    renderCuisineOptions();
    render();
  })
  .catch((err) => {
    emptyMsg.hidden = false;
    emptyMsg.textContent = "Couldn't load places from the database.";
    console.error(err);
  });
