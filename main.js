"use strict";

const {
  Plugin,
  ItemView,
  PluginSettingTab,
  Setting,
  Notice,
  TFile,
  TFolder,
  normalizePath,
  addIcon,
  debounce,
  Platform,
} = require("obsidian");

const VIEW_TYPE_BLUE_HOME = "sheyla-blue-home-view";
const RIBBON_ICON_ID = "sheyla-blue-home-cd";

const BUILTIN_TRACKS = [];

const DEFAULT_SETTINGS = {
  openOnStartup: true,
  replaceNewTabs: true,
  focusSearchOnOpen: false,
  openNoteInNewTab: false,
  homeTitle: "Blue Sticker Diary",
  collageHeading: "NewJeans",
  groupPhotoPath: "",
  portraitPhotoPath: "",
  dailyNoteFolder: "Daily Notes",
  heatmapWeeks: 28,
  excludedFolders: ".obsidian, .trash, Attachment",
  musicFolder: "",
  musicVolume: 55,
  focusMinutes: 25,
  showCollageCard: true,
  showMusicCard: true,
  showHeatmapCard: true,
  showCalendarCard: true,
  showTodoCard: true,
  showHabitCard: true,
  showRecentCard: true,
  shortcuts: [
    { label: "Weekly Plan", path: "Plans/Weekly Plan.md" },
    { label: "Ideas & Notes", path: "Notes/Ideas.md" },
    { label: "Reading List", path: "Reading/Books.md" },
    { label: "Bucket List", path: "Life/Bucket List.md" },
  ],
};

const DEFAULT_STORE = {
  scratch: "",
  todos: [
    { id: 1, text: "整理本周工作周报与下周计划", cat: "work", done: true },
    { id: 2, text: "Review 团队架构方案文档并补充建议", cat: "work", done: false },
    { id: 3, text: "准备周四下午 1:1 沟通提纲", cat: "work", done: false },
    { id: 4, text: "梳理季度技术调研与学习笔记", cat: "work", done: false },
    { id: 5, text: "构思下期 AI 效率工具视频选题", cat: "post", done: true },
    { id: 6, text: "录制周三更新的 3 分钟口播素材", cat: "post", done: false },
    { id: 7, text: "设计新视频封面并微调冰蓝配色", cat: "post", done: false },
    { id: 8, text: "剪辑上次周末短途旅行 Vlog", cat: "post", done: false },
    { id: 9, text: "晚上去网球场对打练习 1 小时", cat: "life", done: false },
    { id: 10, text: "慢跑 5km 打卡并做 15 分钟拉伸", cat: "life", done: true },
    { id: 11, text: "整理本月消费账单与相册存储空间", cat: "life", done: false },
    { id: 12, text: "复习 30 个实用英语口语表达", cat: "life", done: false },
  ],
  calendarEvents: {},
  habitNames: ["网球 1h", "跑步 5km", "跳舞练习", "力量训练", "创作输出", "英语口语", "早睡护肤"],
  habitWeeks: {},
  activityLog: {},
  focusStats: {},
};

const WD_CN = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const MONTHS_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DSHORT = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];

function formatDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function parseDateKey(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function formatTimeMMSS(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function formatRelativeTime(mtime) {
  const diff = Math.max(0, Date.now() - mtime);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "刚刚";
  if (mins < 60) return `${mins}m 前`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h 前`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}天前`;
  return formatDateKey(new Date(mtime));
}

function getMondayOfWeek(baseDate, weekOffset = 0) {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
  const day = d.getDay();
  const diffToMon = (day + 6) % 7;
  d.setDate(d.getDate() - diffToMon + weekOffset * 7);
  return d;
}

function getIsoWeekKey(mondayDate) {
  const d = new Date(Date.UTC(mondayDate.getFullYear(), mondayDate.getMonth(), mondayDate.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function appendHighlightedText(parent, text, query) {
  if (!query) {
    parent.appendText(text);
    return;
  }
  const lower = text.toLowerCase();
  const qLower = query.toLowerCase();
  let pos = 0;
  let hits = 0;
  while (pos < text.length && hits < 8) {
    const idx = lower.indexOf(qLower, pos);
    if (idx === -1) break;
    if (idx > pos) parent.appendText(text.slice(pos, idx));
    parent.createEl("mark", { cls: "sbh-hl", text: text.slice(idx, idx + query.length) });
    pos = idx + query.length;
    hits++;
  }
  if (pos < text.length) parent.appendText(text.slice(pos));
}

/* ==========================================================================
   FULL-VAULT INCREMENTAL SEARCH INDEX
   ========================================================================== */
class VaultSearchEngine {
  constructor(plugin) {
    this.plugin = plugin;
    this.cache = new Map(); // path -> { mtime, content, lower }
    this.indexPromise = null;
    this.indexing = false;
    this.indexedCount = 0;
    this.totalCount = 0;
  }

  getExcludedPrefixes() {
    return (this.plugin.settings.excludedFolders || "")
      .split(",")
      .map((s) => normalizePath(s.trim()).toLowerCase())
      .filter(Boolean);
  }

  isExcluded(filePath) {
    const lower = filePath.toLowerCase();
    const prefixes = this.getExcludedPrefixes();
    return prefixes.some((p) => lower === p || lower.startsWith(`${p}/`));
  }

  invalidate(filePath) {
    if (filePath) this.cache.delete(filePath);
    else this.cache.clear();
  }

  ensureIndexed(onDone) {
    if (this.indexPromise) {
      if (onDone) this.indexPromise.then(onDone);
      return this.indexPromise;
    }
    const files = this.plugin.app.vault.getMarkdownFiles().filter((f) => !this.isExcluded(f.path));
    this.totalCount = files.length;
    const pending = files.filter((f) => {
      const hit = this.cache.get(f.path);
      return !hit || hit.mtime !== f.stat.mtime;
    });
    if (pending.length === 0) {
      this.indexedCount = files.length;
      if (onDone) onDone();
      return Promise.resolve();
    }
    this.indexing = true;
    const batchSize = 100;
    this.indexPromise = (async () => {
      try {
        for (let i = 0; i < pending.length; i += batchSize) {
          if (this.plugin.unloaded) break;
          const slice = pending.slice(i, i + batchSize);
          await Promise.all(
            slice.map(async (file) => {
              try {
                const raw = await this.plugin.app.vault.cachedRead(file);
                this.cache.set(file.path, {
                  mtime: file.stat.mtime,
                  content: raw,
                  lower: raw.toLowerCase(),
                });
              } catch {
                // skip unreadable file
              }
            })
          );
          this.indexedCount = Math.min(files.length, this.cache.size);
          await new Promise((r) => setTimeout(r, 4));
        }
      } finally {
        this.indexing = false;
        this.indexPromise = null;
      }
      if (onDone && !this.plugin.unloaded) onDone();
    })();
    return this.indexPromise;
  }

  searchSync(query, scope = "all", limit = 24) {
    const q = query.trim();
    if (!q) return { items: [], indexing: this.indexing, totalMatches: 0 };
    const qLower = q.toLowerCase();
    const files = this.plugin.app.vault.getMarkdownFiles().filter((f) => !this.isExcluded(f.path));

    const scored = [];
    for (const file of files) {
      const nameLower = file.basename.toLowerCase();
      const pathLower = file.path.toLowerCase();
      let score = 0;
      let snippet = "";

      if (nameLower === qLower) score += 120;
      else if (nameLower.startsWith(qLower)) score += 80;
      else if (nameLower.includes(qLower)) score += 55;
      else if (pathLower.includes(qLower)) score += 28;

      if (scope === "all") {
        const entry = this.cache.get(file.path);
        if (entry) {
          const idx = entry.lower.indexOf(qLower);
          if (idx !== -1) {
            score += 36;
            const start = Math.max(0, idx - 34);
            const end = Math.min(entry.content.length, idx + q.length + 76);
            const rawSlice = entry.content.slice(start, end).replace(/\s+/g, " ").trim();
            snippet = (start > 0 ? "…" : "") + rawSlice + (end < entry.content.length ? "…" : "");
          }
        }
      }

      if (score > 0) {
        const recencyDays = Math.max(0, (Date.now() - file.stat.mtime) / 86400000);
        score += Math.max(0, 12 - recencyDays * 0.25);
        scored.push({ file, score, snippet });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return {
      items: scored.slice(0, limit),
      indexing: this.indexing,
      totalMatches: scored.length,
    };
  }
}

/* ==========================================================================
   PERSISTENT BLUE NOTES MP3 AUDIO & FOCUS CONTROLLER
   ========================================================================== */
class BlueAudioController {
  constructor(plugin) {
    this.plugin = plugin;
    this.audio = new Audio();
    this.audio.preload = "metadata";
    this.tracks = [];
    this.trackIndex = 0;
    this.isPlaying = false;
    this.loopSingle = false;
    this.blobUrls = new Map();
    this.listeners = new Set();

    // Focus timer state (independent of audio playback so both work smoothly)
    this.focusRunning = false;
    this.focusSecondsLeft = (plugin.settings.focusMinutes || 25) * 60;
    this.focusInterval = null;

    this.audio.addEventListener("timeupdate", () => this.emit());
    this.audio.addEventListener("loadedmetadata", () => this.emit());
    this.audio.addEventListener("play", () => {
      this.isPlaying = true;
      this.emit();
    });
    this.audio.addEventListener("pause", () => {
      this.isPlaying = false;
      this.emit();
    });
    this.audio.addEventListener("ended", () => {
      if (this.loopSingle) {
        this.audio.currentTime = 0;
        void this.audio.play().catch(() => {});
      } else {
        void this.step(1, true);
      }
    });
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn();
  }

  refreshPlaylist() {
    const tracks = [];
    const customFolder = normalizePath((this.plugin.settings.musicFolder || "").trim());
    if (customFolder) {
      const audioExts = new Set(["mp3", "m4a", "wav", "ogg", "flac", "aac"]);
      const folderPrefix = `${customFolder}/`.toLowerCase();
      const files = this.plugin.app.vault
        .getFiles()
        .filter((f) => f.path.toLowerCase().startsWith(folderPrefix) && audioExts.has(f.extension.toLowerCase()))
        .sort((a, b) => a.basename.localeCompare(b.basename));
      for (const f of files) {
        tracks.push({
          id: `vault:${f.path}`,
          title: f.basename,
          album: customFolder,
          coverUrl: this.plugin.pluginAssetUrl("assets/albums/vinyl-blue.svg"),
          vaultPath: f.path,
          isPluginAsset: false,
        });
      }
    }

    if (tracks.length === 0) {
      for (const item of BUILTIN_TRACKS) {
        tracks.push({
          id: item.id,
          title: item.title,
          album: item.album,
          coverUrl: this.plugin.pluginAssetUrl(item.coverRel),
          vaultPath: this.plugin.pluginAssetRelPath(item.audioRel),
          isPluginAsset: true,
        });
      }
    }

    this.tracks = tracks;
    if (this.trackIndex >= this.tracks.length) this.trackIndex = 0;
    this.setVolume(this.plugin.settings.musicVolume);
    this.emit();
  }

  get currentTrack() {
    return this.tracks[this.trackIndex] || null;
  }

  setVolume(volPercent) {
    const v = Math.max(0, Math.min(100, Number(volPercent) || 55));
    this.audio.volume = v / 100;
  }

  async resolveAudioSrc(track) {
    if (!track) return "";
    if (this.blobUrls.has(track.vaultPath)) return this.blobUrls.get(track.vaultPath);
    try {
      const resource = this.plugin.app.vault.adapter.getResourcePath(track.vaultPath);
      if (resource) return resource;
    } catch {
      // fallback to readBinary below
    }
    const buf = await this.plugin.app.vault.adapter.readBinary(track.vaultPath);
    const ext = track.vaultPath.split(".").pop().toLowerCase();
    const mime = ext === "mp3" ? "audio/mpeg" : ext === "wav" ? "audio/wav" : ext === "ogg" ? "audio/ogg" : "audio/mp4";
    const url = URL.createObjectURL(new Blob([buf], { type: mime }));
    this.blobUrls.set(track.vaultPath, url);
    return url;
  }

  async loadCurrentTrack(autoplay = false) {
    const track = this.currentTrack;
    if (!track) return;
    try {
      const src = await this.resolveAudioSrc(track);
      if (this.audio.src !== src) {
        this.audio.src = src;
        this.audio.load();
      }
      if (autoplay) {
        await this.audio.play();
      }
    } catch (err) {
      // Fallback to Blob URL if direct app:// resource path had issues
      try {
        const buf = await this.plugin.app.vault.adapter.readBinary(track.vaultPath);
        const url = URL.createObjectURL(new Blob([buf], { type: "audio/mp4" }));
        this.blobUrls.set(track.vaultPath, url);
        this.audio.src = url;
        this.audio.load();
        if (autoplay) await this.audio.play();
      } catch (fallbackErr) {
        new Notice(`无法播放音频：${track.title}`);
      }
    }
    this.emit();
  }

  async togglePlay() {
    if (!this.currentTrack) return;
    if (this.isPlaying) {
      this.audio.pause();
      return;
    }
    if (!this.audio.src) {
      await this.loadCurrentTrack(true);
    } else {
      try {
        await this.audio.play();
      } catch {
        await this.loadCurrentTrack(true);
      }
    }
  }

  async step(delta, autoplay = null) {
    if (!this.tracks.length) return;
    const shouldPlay = autoplay !== null ? autoplay : this.isPlaying;
    this.trackIndex = (this.trackIndex + delta + this.tracks.length) % this.tracks.length;
    await this.loadCurrentTrack(shouldPlay);
  }

  seek(ratio) {
    if (!Number.isFinite(this.audio.duration) || this.audio.duration <= 0) return;
    this.audio.currentTime = Math.max(0, Math.min(this.audio.duration, ratio * this.audio.duration));
    this.emit();
  }

  toggleLoop() {
    this.loopSingle = !this.loopSingle;
    this.emit();
  }

  toggleFocus() {
    if (this.focusRunning) {
      clearInterval(this.focusInterval);
      this.focusInterval = null;
      this.focusRunning = false;
      this.emit();
      return;
    }
    if (this.focusSecondsLeft <= 0) {
      this.focusSecondsLeft = (this.plugin.settings.focusMinutes || 25) * 60;
    }
    this.focusRunning = true;
    this.focusInterval = window.setInterval(() => {
      if (this.focusSecondsLeft > 0) {
        this.focusSecondsLeft -= 1;
        this.emit();
      } else {
        clearInterval(this.focusInterval);
        this.focusInterval = null;
        this.focusRunning = false;
        const todayKey = formatDateKey(new Date());
        this.plugin.store.focusStats[todayKey] = (this.plugin.store.focusStats[todayKey] || 0) + 1;
        void this.plugin.saveAllData();
        new Notice("✧ 一轮专注完成啦！休息一下吧 ♡");
        this.emit();
      }
    }, 1000);
    this.emit();
  }

  resetFocus() {
    if (this.focusInterval) {
      clearInterval(this.focusInterval);
      this.focusInterval = null;
    }
    this.focusRunning = false;
    this.focusSecondsLeft = (this.plugin.settings.focusMinutes || 25) * 60;
    this.emit();
  }

  destroy() {
    if (this.focusInterval) clearInterval(this.focusInterval);
    this.audio.pause();
    this.audio.src = "";
    for (const url of this.blobUrls.values()) URL.revokeObjectURL(url);
    this.blobUrls.clear();
    this.listeners.clear();
  }
}

/* ==========================================================================
   MAIN WORKSPACE ITEMVIEW (BLUE STICKER DIARY HOME)
   ========================================================================== */
class BlueHomeView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.navigation = true;
    this.clockInterval = null;
    this.audioUnsub = null;

    // Interactive view state
    const today = new Date();
    this.searchQuery = "";
    this.searchScope = "all";
    this.searchSelectedIdx = 0;
    this.searchItems = [];
    this.selectedHeatmapDay = null;
    this.calYear = today.getFullYear();
    this.calMonth = today.getMonth();
    this.selectedCalDay = formatDateKey(today);
    this.todoFilter = "all";
    this.habitWeekOffset = 0;

    // Cached refs for lightweight live updates (clock & audio scrubber)
    this.clockEl = null;
    this.greetEl = null;
    this.mp3Refs = null;
    this.searchInputEl = null;
    this.lightboxEl = null;
  }

  getViewType() {
    return VIEW_TYPE_BLUE_HOME;
  }

  getDisplayText() {
    return this.plugin.settings.homeTitle || "Blue Sticker Diary";
  }

  getIcon() {
    return RIBBON_ICON_ID;
  }

  async onOpen() {
    this.contentEl.empty();
    this.contentEl.addClass("sbh-view");
    this.contentEl.style.setProperty(
      "--sbh-paper-tex",
      `url("${this.plugin.pluginAssetUrl("assets/paper.png")}")`
    );

    this.render();
    this.audioUnsub = this.plugin.audio.subscribe(() => this.syncMp3UI());
    this.clockInterval = window.setInterval(() => this.updateClock(), 15000);
    // Warm up full-text search cache asynchronously right after initial paint
    window.setTimeout(() => void this.plugin.searchEngine.ensureIndexed(), 50);

    if (this.plugin.settings.focusSearchOnOpen && !Platform.isMobile && this.searchInputEl) {
      window.setTimeout(() => this.searchInputEl?.focus(), 60);
    }
  }

  async onClose() {
    if (this.clockInterval) {
      clearInterval(this.clockInterval);
      this.clockInterval = null;
    }
    if (this.audioUnsub) {
      this.audioUnsub();
      this.audioUnsub = null;
    }
    this.closeLightbox();
  }

  render() {
    const scrollTop = this.contentEl.parentElement ? this.contentEl.parentElement.scrollTop : 0;
    this.contentEl.empty();
    this.mp3Refs = null;

    const shell = this.contentEl.createDiv({ cls: "sbh-shell" });
    const activityMap = this.plugin.computeActivityMap();

    this.renderHeader(shell);

    // Row 1: NewJeans Collage + Vault Stats (7) | Blue Notes MP3 Player (5)
    if (this.plugin.settings.showCollageCard || this.plugin.settings.showMusicCard) {
      const row1 = shell.createDiv({ cls: "sbh-row" });
      const both = this.plugin.settings.showCollageCard && this.plugin.settings.showMusicCard;
      if (this.plugin.settings.showCollageCard) {
        this.renderCollageCard(row1, both ? "sbh-span-7" : "sbh-span-12", activityMap);
      }
      if (this.plugin.settings.showMusicCard) {
        this.renderMp3Card(row1, both ? "sbh-span-5" : "sbh-span-12");
      }
    }

    // Row 2: Calendar (4 cols) + Note Activity Heatmap (8 cols, generous proportion)
    if (this.plugin.settings.showCalendarCard || this.plugin.settings.showHeatmapCard) {
      const row2 = shell.createDiv({ cls: "sbh-row" });
      const both = this.plugin.settings.showCalendarCard && this.plugin.settings.showHeatmapCard;
      if (this.plugin.settings.showCalendarCard) {
        this.renderCalendarCard(row2, both ? "sbh-span-4" : "sbh-span-12", activityMap);
      }
      if (this.plugin.settings.showHeatmapCard) {
        this.renderHeatmapCard(row2, both ? "sbh-span-8" : "sbh-span-12", activityMap);
      }
    }

    // Row 3: To-Do List (6 cols) + Weekly Habit Tracker (6 cols)
    if (this.plugin.settings.showTodoCard || this.plugin.settings.showHabitCard) {
      const row3 = shell.createDiv({ cls: "sbh-row" });
      const both = this.plugin.settings.showTodoCard && this.plugin.settings.showHabitCard;
      if (this.plugin.settings.showTodoCard) {
        this.renderTodoCard(row3, both ? "sbh-span-6" : "sbh-span-12");
      }
      if (this.plugin.settings.showHabitCard) {
        this.renderHabitCard(row3, both ? "sbh-span-6" : "sbh-span-12");
      }
    }

    // Row 4: Recent Notes (7 cols) + Quick Scratchpad (5 cols)
    if (this.plugin.settings.showRecentCard) {
      const row4 = shell.createDiv({ cls: "sbh-row" });
      this.renderRecentCard(row4, "sbh-span-7");
      this.renderScratchCard(row4, "sbh-span-5");
    }

    this.updateClock();
    this.syncMp3UI();

    if (this.contentEl.parentElement && scrollTop > 0) {
      this.contentEl.parentElement.scrollTop = scrollTop;
    }
  }

  /* ==================== HEADER + FULL-CONTENT SEARCH ==================== */
  renderHeader(shell) {
    const header = shell.createEl("header", { cls: "sbh-paper sbh-header" });
    const top = header.createDiv({ cls: "sbh-header-top" });

    const brand = top.createDiv({ cls: "sbh-brand" });
    brand.createSpan({ cls: "sbh-tiny-cd" });
    brand.createDiv({ cls: "sbh-brand-title", text: this.plugin.settings.homeTitle || "Blue Sticker Diary" });

    this.clockEl = top.createSpan({ cls: "sbh-clock-pill" });

    const actions = top.createDiv({ cls: "sbh-header-actions" });
    const newNoteBtn = actions.createEl("button", { cls: "sbh-pill sbh-cta", text: "+ 新建笔记" });
    newNoteBtn.addEventListener("click", () => void this.plugin.createNewNote());

    const dailyBtn = actions.createEl("button", { cls: "sbh-pill", text: "今日日记" });
    dailyBtn.addEventListener("click", () => void this.plugin.openOrCreateDailyNote(formatDateKey(new Date())));

    const refreshBtn = actions.createEl("button", { cls: "sbh-pill", text: "↻" , attr: { title: "刷新工作台" } });
    refreshBtn.addEventListener("click", () => {
      this.plugin.searchEngine.invalidate();
      this.render();
      new Notice("已刷新");
    });

    const settingsBtn = actions.createEl("button", { cls: "sbh-pill", text: "⚙ 设置" });
    settingsBtn.addEventListener("click", () => this.plugin.openSettings());

    // Carrot-home inspired centered full-content search stage
    const stage = header.createDiv({ cls: "sbh-search-stage" });
    const bar = stage.createDiv({ cls: "sbh-search-bar" });
    bar.createSpan({ cls: "sbh-search-icon", text: "⌕" });

    const input = bar.createEl("input", {
      cls: "sbh-search-input",
      attr: {
        type: "text",
        placeholder: "搜索笔记标题或正文内容…",
      },
    });
    input.value = this.searchQuery;
    this.searchInputEl = input;

    const scopeWrap = bar.createDiv({ cls: "sbh-search-scope" });
    const btnAll = scopeWrap.createEl("button", {
      cls: `sbh-scope-btn ${this.searchScope === "all" ? "active" : ""}`,
      text: "全文",
    });
    const btnTitle = scopeWrap.createEl("button", {
      cls: `sbh-scope-btn ${this.searchScope === "title" ? "active" : ""}`,
      text: "仅标题",
    });

    const clearBtn = bar.createEl("button", {
      cls: "sbh-search-clear",
      text: "×",
      attr: { title: "清空搜索" },
    });
    clearBtn.style.display = this.searchQuery ? "inline-flex" : "none";

    const resultsBox = stage.createDiv({ cls: "sbh-search-results" });
    resultsBox.style.display = "none";

    const renderSearchResults = () => {
      const q = input.value.trim();
      this.searchQuery = input.value;
      clearBtn.style.display = q ? "inline-flex" : "none";
      if (!q) {
        resultsBox.style.display = "none";
        resultsBox.empty();
        this.searchItems = [];
        return;
      }

      if (this.searchScope === "all" && this.plugin.searchEngine.cache.size < this.plugin.searchEngine.totalCount) {
        void this.plugin.searchEngine.ensureIndexed(() => {
          if (input.value.trim() === q && resultsBox.style.display !== "none") renderSearchResults();
        });
      }

      const res = this.plugin.searchEngine.searchSync(q, this.searchScope, 24);
      this.searchItems = res.items;
      this.searchSelectedIdx = Math.min(this.searchSelectedIdx, Math.max(0, res.items.length - 1));

      resultsBox.empty();
      resultsBox.style.display = "block";

      const meta = resultsBox.createDiv({ cls: "sbh-search-meta" });
      meta.createSpan({
        text: res.totalMatches
          ? `找到 ${res.totalMatches} 篇相关笔记${res.totalMatches > res.items.length ? `（显示前 ${res.items.length} 条）` : ""}`
          : "没有找到匹配的笔记",
      });
      meta.createSpan({
        text: res.indexing ? "正在后台补充全文索引…" : this.searchScope === "all" ? "标题 + 正文检索" : "仅标题检索",
      });

      if (!res.items.length) return;

      res.items.forEach((item, idx) => {
        const row = resultsBox.createEl("button", {
          cls: `sbh-search-item ${idx === this.searchSelectedIdx ? "is-selected" : ""}`,
        });
        const topLine = row.createDiv({ cls: "sbh-search-item-top" });
        const titleEl = topLine.createSpan({ cls: "sbh-search-title" });
        appendHighlightedText(titleEl, item.file.basename, q);

        const folder = item.file.parent ? item.file.parent.path : "";
        topLine.createSpan({
          cls: "sbh-search-folder",
          text: `${folder || "根目录"} · ${formatRelativeTime(item.file.stat.mtime)}`,
        });

        if (item.snippet) {
          const snipEl = row.createDiv({ cls: "sbh-search-snippet" });
          appendHighlightedText(snipEl, item.snippet, q);
        }

        row.addEventListener("mouseenter", () => {
          this.searchSelectedIdx = idx;
          resultsBox.querySelectorAll(".sbh-search-item").forEach((el, i) => {
            el.toggleClass("is-selected", i === idx);
          });
        });

        row.addEventListener("click", (evt) => {
          const inNewTab = evt.metaKey || evt.ctrlKey || this.plugin.settings.openNoteInNewTab;
          void this.plugin.openFile(item.file, inNewTab);
          resultsBox.style.display = "none";
        });
      });
    };

    const debouncedSearch = debounce(() => void renderSearchResults(), 120, true);
    input.addEventListener("input", () => {
      this.searchSelectedIdx = 0;
      debouncedSearch();
    });
    input.addEventListener("focus", () => {
      void this.plugin.searchEngine.ensureIndexed();
      if (input.value.trim()) void renderSearchResults();
    });
    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Escape") {
        input.value = "";
        this.searchQuery = "";
        resultsBox.style.display = "none";
        clearBtn.style.display = "none";
        input.blur();
      } else if (evt.key === "ArrowDown" && this.searchItems.length) {
        evt.preventDefault();
        this.searchSelectedIdx = (this.searchSelectedIdx + 1) % this.searchItems.length;
        resultsBox.querySelectorAll(".sbh-search-item").forEach((el, i) => {
          el.toggleClass("is-selected", i === this.searchSelectedIdx);
          if (i === this.searchSelectedIdx) el.scrollIntoView({ block: "nearest" });
        });
      } else if (evt.key === "ArrowUp" && this.searchItems.length) {
        evt.preventDefault();
        this.searchSelectedIdx = (this.searchSelectedIdx - 1 + this.searchItems.length) % this.searchItems.length;
        resultsBox.querySelectorAll(".sbh-search-item").forEach((el, i) => {
          el.toggleClass("is-selected", i === this.searchSelectedIdx);
          if (i === this.searchSelectedIdx) el.scrollIntoView({ block: "nearest" });
        });
      } else if (evt.key === "Enter" && this.searchItems.length) {
        evt.preventDefault();
        const picked = this.searchItems[this.searchSelectedIdx];
        if (picked) {
          const inNewTab = evt.metaKey || evt.ctrlKey || this.plugin.settings.openNoteInNewTab;
          void this.plugin.openFile(picked.file, inNewTab);
          resultsBox.style.display = "none";
        }
      }
    });

    btnAll.addEventListener("click", () => {
      this.searchScope = "all";
      btnAll.addClass("active");
      btnTitle.removeClass("active");
      void renderSearchResults();
    });
    btnTitle.addEventListener("click", () => {
      this.searchScope = "title";
      btnTitle.addClass("active");
      btnAll.removeClass("active");
      void renderSearchResults();
    });
    clearBtn.addEventListener("click", () => {
      input.value = "";
      this.searchQuery = "";
      resultsBox.style.display = "none";
      clearBtn.style.display = "none";
      input.focus();
    });

    // Close dropdown when clicking outside the search stage
    this.registerDomEvent(document, "click", (evt) => {
      if (!stage.contains(evt.target)) resultsBox.style.display = "none";
    });

    // Quick shortcut pills row
    const shortcuts = this.plugin.settings.shortcuts || [];
    if (shortcuts.length) {
      const scRow = header.createDiv({ cls: "sbh-shortcuts-row" });
      for (const sc of shortcuts) {
        if (!sc || !sc.label || !sc.path) continue;
        const b = scRow.createEl("button", { cls: "sbh-pill", text: sc.label });
        b.addEventListener("click", (evt) => {
          void this.plugin.openPath(sc.path, evt.metaKey || evt.ctrlKey || this.plugin.settings.openNoteInNewTab);
        });
      }
    }
  }

  /* ==================== ROW 1 LEFT: NEWJEANS COLLAGE + PURE VAULT STATS ==================== */
  renderCollageCard(row, spanCls, activityMap) {
    const card = row.createEl("article", { cls: `sbh-paper ${spanCls} sbh-hero-spread` });
    const collage = card.createDiv({ cls: "sbh-collage" });

    const titleWrap = collage.createDiv({ cls: "sbh-collage-title" });
    titleWrap.createEl("h1", { text: this.plugin.settings.collageHeading || "NewJeans" });

    collage.createEl("img", {
      cls: "sbh-sticker sbh-home-star",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/star-puffy.svg"), alt: "" },
    });
    collage.createDiv({ cls: "sbh-collage-cloth" });
    collage.createDiv({ cls: "sbh-collage-blue-paper" });

    const groupSrc = this.plugin.resolvePhotoUrl(
      this.plugin.settings.groupPhotoPath,
      "assets/photos/placeholder-wide.svg"
    );
    const portraitSrc = this.plugin.resolvePhotoUrl(
      this.plugin.settings.portraitPhotoPath,
      "assets/photos/placeholder-portrait.svg"
    );

    const fig1 = collage.createEl("figure", { cls: "sbh-photo-frame sbh-home-photo" });
    fig1.createEl("img", { attr: { src: groupSrc, alt: "NewJeans Group Photo" } });
    fig1.addEventListener("click", () => this.openLightbox(groupSrc, "NewJeans"));

    collage.createSpan({ cls: "sbh-tape sbh-home-tape" });
    collage.createEl("img", {
      cls: "sbh-sticker sbh-home-bow",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/bow-blue.svg"), alt: "" },
    });

    const fig2 = collage.createEl("figure", { cls: "sbh-photo-frame sbh-home-small-photo" });
    fig2.createEl("img", { attr: { src: portraitSrc, alt: "NewJeans Portrait Photo" } });
    fig2.addEventListener("click", () => this.openLightbox(portraitSrc, "NewJeans"));

    collage.createEl("img", {
      cls: "sbh-sticker sbh-home-shell",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/shell-blue.svg"), alt: "" },
    });
    collage.createEl("img", {
      cls: "sbh-sticker sbh-home-silver",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/star-silver.svg"), alt: "" },
    });

    // Right side: Pure Vault Statistics Panel
    const side = card.createDiv({ cls: "sbh-diary-side" });
    this.greetEl = side.createEl("h2", { cls: "sbh-greet-h", text: "Good evening, Sheyla" });

    const now = new Date();
    const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayKey = formatDateKey(todayMidnight);
    const mdFiles = this.plugin.app.vault.getMarkdownFiles().filter((f) => !this.plugin.searchEngine.isExcluded(f.path));
    const totalNotes = mdFiles.length;
    const todayEdits = (activityMap.get(todayKey) || []).length;

    // Last 7 days distinct modified notes
    const weekSet = new Set();
    for (let i = 0; i < 7; i++) {
      const d = new Date(todayMidnight);
      d.setDate(d.getDate() - i);
      (activityMap.get(formatDateKey(d)) || []).forEach((p) => weekSet.add(p));
    }

    // Current active streak
    let streak = 0;
    for (let offset = 0; offset < 365; offset++) {
      const d = new Date(todayMidnight);
      d.setDate(d.getDate() - offset);
      const c = (activityMap.get(formatDateKey(d)) || []).length;
      if (c > 0) streak++;
      else if (offset === 0) continue;
      else break;
    }

    const kpiGrid = side.createDiv({ cls: "sbh-kpi-grid" });
    const kpis = [
      { num: totalNotes.toLocaleString(), label: "笔记总数", highlight: true },
      { num: String(weekSet.size), label: "近 7 天修改" },
      { num: String(todayEdits), label: "今日修改" },
      { num: `${streak} 天`, label: "连续记录" },
    ];
    for (const k of kpis) {
      const c = kpiGrid.createDiv({ cls: `sbh-kpi-card${k.highlight ? " is-highlight" : ""}` });
      c.createDiv({ cls: "sbh-kpi-num", text: k.num });
      c.createDiv({ cls: "sbh-kpi-label", text: k.label });
    }

    const y0 = new Date(now.getFullYear(), 0, 1);
    const y1 = new Date(now.getFullYear() + 1, 0, 1);
    const pct = Math.min(100, Math.max(0, ((now - y0) / (y1 - y0)) * 100));
    const daysLeft = Math.max(0, Math.ceil((y1 - now) / 86400000));

    const ticket = side.createDiv({ cls: "sbh-stats-ticket" });
    const sRow = ticket.createDiv({ cls: "sbh-stats-row" });
    sRow.createSpan({ text: `${now.getFullYear()}` });
    sRow.createSpan({ text: `${pct.toFixed(1)}% · 剩 ${daysLeft} 天` });

    const track = ticket.createDiv({ cls: "sbh-bar-track" });
    const fill = track.createDiv({ cls: "sbh-bar-fill" });
    fill.style.width = `${pct.toFixed(1)}%`;
  }

  /* ==================== ROW 1 RIGHT: REAL BLUE NOTES MP3 PLAYER ==================== */
  renderMp3Card(row, spanCls) {
    const card = row.createEl("article", { cls: `sbh-paper sbh-sheet sbh-mp3-sheet ${spanCls}` });

    const player = card.createEl("section", { cls: "sbh-mp3" });
    player.createSpan({ cls: "sbh-tape sbh-player-tape" });

    const brand = player.createDiv({ cls: "sbh-player-brand" });
    const brandText = brand.createSpan({ text: "BLUE NOTES " });
    brandText.createEl("i", { text: "MP3" });
    brand.createSpan({ cls: "sbh-player-jack" });

    const songCard = player.createDiv({ cls: "sbh-song-card" });
    const scrTop = songCard.createDiv({ cls: "sbh-screen-top" });
    const loopBtn = scrTop.createEl("button", { cls: "sbh-eyebrow", text: "列表循环" });
    loopBtn.style.fontSize = "9.5px";
    loopBtn.addEventListener("click", () => this.plugin.audio.toggleLoop());
    const posEl = scrTop.createSpan({ text: "01 / 05" });

    const scrBody = songCard.createDiv({ cls: "sbh-screen-body" });
    const coverStack = scrBody.createDiv({ cls: "sbh-cover-stack" });
    coverStack.createSpan({ cls: "sbh-cover-back" });
    const coverImg = coverStack.createEl("img", { attr: { alt: "Album Cover" } });

    const copy = scrBody.createDiv({ cls: "sbh-song-copy" });
    const statusEl = copy.createSpan({ cls: "sbh-song-status", text: "READY" });
    const titleEl = copy.createEl("h3", { text: "Hype Boy" });
    const albumEl = copy.createEl("p", { text: "New Jeans" });

    const scrub = songCard.createDiv({ cls: "sbh-audio-scrub" });
    const wave = scrub.createSpan({ cls: "sbh-wave" });
    for (let i = 0; i < 7; i++) wave.createEl("i");
    const curTimeEl = scrub.createSpan({ text: "00:00" });
    const scrubInput = scrub.createEl("input", {
      cls: "sbh-scrub-range",
      attr: { type: "range", min: "0", max: "1000", value: "0" },
    });
    scrubInput.addEventListener("input", () => {
      this.plugin.audio.seek(Number(scrubInput.value) / 1000);
    });
    const durTimeEl = scrub.createSpan({ text: "00:00" });

    const ctrls = player.createDiv({ cls: "sbh-mp3-controls" });
    const prevBtn = ctrls.createEl("button", { cls: "sbh-skip-btn" });
    prevBtn.createSpan({ text: "Ⅰ◀" });
    prevBtn.createEl("small", { text: "上一首" });
    prevBtn.addEventListener("click", () => void this.plugin.audio.step(-1));

    const playBtn = ctrls.createEl("button", { cls: "sbh-play-btn" });
    const playGlyph = playBtn.createSpan({ text: "▶" });
    const playLabel = playBtn.createEl("small", { text: "播放" });
    playBtn.addEventListener("click", () => void this.plugin.audio.togglePlay());

    const nextBtn = ctrls.createEl("button", { cls: "sbh-skip-btn" });
    nextBtn.createSpan({ text: "▶Ⅰ" });
    nextBtn.createEl("small", { text: "下一首" });
    nextBtn.addEventListener("click", () => void this.plugin.audio.step(1));

    player.createEl("img", {
      cls: "sbh-sticker sbh-player-shell",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/shell-pearl.svg"), alt: "" },
    });
    player.createEl("img", {
      cls: "sbh-sticker sbh-player-star",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/star-silver.svg"), alt: "" },
    });

    const foot = card.createDiv({ cls: "sbh-mp3-footer" });
    const volWrap = foot.createDiv({ cls: "sbh-vol-wrap" });
    volWrap.createSpan({ text: "♪" });
    const volRange = volWrap.createEl("input", {
      cls: "sbh-vol-range",
      attr: { type: "range", min: "0", max: "100", value: String(this.plugin.settings.musicVolume) },
    });
    volRange.addEventListener("input", () => {
      const v = Number(volRange.value);
      this.plugin.settings.musicVolume = v;
      this.plugin.audio.setVolume(v);
      void this.plugin.saveAllData();
    });

    const focusBtn = foot.createEl("button", {
      cls: "sbh-focus-mini",
      attr: { title: "点击开始/暂停专注，右键重置" },
    });
    focusBtn.addEventListener("click", () => this.plugin.audio.toggleFocus());
    focusBtn.addEventListener("contextmenu", (evt) => {
      evt.preventDefault();
      this.plugin.audio.resetFocus();
    });

    this.mp3Refs = {
      songCard,
      loopBtn,
      posEl,
      coverImg,
      statusEl,
      titleEl,
      albumEl,
      curTimeEl,
      durTimeEl,
      scrubInput,
      playGlyph,
      playLabel,
      focusBtn,
    };
  }

  syncMp3UI() {
    if (!this.mp3Refs) return;
    const ctrl = this.plugin.audio;
    const tr = ctrl.currentTrack;
    const r = this.mp3Refs;

    r.songCard.toggleClass("is-playing", ctrl.isPlaying);
    r.loopBtn.textContent = ctrl.loopSingle ? "单曲循环" : "列表循环";

    if (tr) {
      r.posEl.textContent = `${String(ctrl.trackIndex + 1).padStart(2, "0")} / ${String(ctrl.tracks.length).padStart(2, "0")}`;
      if (r.coverImg.getAttribute("src") !== tr.coverUrl) r.coverImg.setAttribute("src", tr.coverUrl);
      r.titleEl.textContent = tr.title;
      r.albumEl.textContent = tr.album;
      r.statusEl.textContent = ctrl.isPlaying ? "♪ PLAYING" : "PAUSED";
    } else {
      r.posEl.textContent = "00 / 00";
      r.coverImg.setAttribute("src", this.plugin.pluginAssetUrl("assets/albums/vinyl-blue.svg"));
      r.titleEl.textContent = "暂无音频";
      r.albumEl.textContent = "请在设置配置本地音乐目录";
    }

    const cur = ctrl.audio.currentTime || 0;
    const dur = Number.isFinite(ctrl.audio.duration) ? ctrl.audio.duration : 0;
    r.curTimeEl.textContent = formatTimeMMSS(cur);
    r.durTimeEl.textContent = formatTimeMMSS(dur);
    if (dur > 0 && document.activeElement !== r.scrubInput) {
      r.scrubInput.value = String(Math.round((cur / dur) * 1000));
    } else if (dur === 0) {
      r.scrubInput.value = "0";
    }

    r.playGlyph.textContent = ctrl.isPlaying ? "Ⅱ" : "▶";
    r.playLabel.textContent = ctrl.isPlaying ? "暂停" : "播放";

    const todayPomos = this.plugin.store.focusStats[formatDateKey(new Date())] || 0;
    r.focusBtn.textContent = `${ctrl.focusRunning ? "⏸" : "✦"} 专注 ${formatTimeMMSS(ctrl.focusSecondsLeft)}${todayPomos ? ` (${todayPomos})` : ""}`;
  }

  /* ==================== ROW 2 RIGHT: GITHUB-STYLE ICE-BLUE ACTIVITY HEATMAP (8 COLS) ==================== */
  renderHeatmapCard(row, spanCls, activityMap) {
    const card = row.createEl("article", { cls: `sbh-paper sbh-sheet ${spanCls}`.trim() });
    const head = card.createDiv({ cls: "sbh-sheet-head" });
    head.createEl("h2", { text: "Note Activity" });
    head.createEl("img", {
      cls: "sbh-head-sticker",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/star-puffy.svg"), alt: "" },
    });

    const weeks = Math.max(16, Math.min(53, Number(this.plugin.settings.heatmapWeeks) || 28));
    const today = new Date();
    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const todayDowMon = (todayMidnight.getDay() + 6) % 7;
    const startDate = new Date(todayMidnight);
    startDate.setDate(startDate.getDate() - todayDowMon - (weeks - 1) * 7);

    const cells = [];
    let totalEdits = 0;
    let activeDays = 0;
    let longestStreak = 0;
    let run = 0;
    let latestActiveKey = null;

    for (let i = 0; i < weeks * 7; i++) {
      const d = new Date(startDate);
      d.setDate(startDate.getDate() + i);
      const key = formatDateKey(d);
      const isFuture = d > todayMidnight;
      const files = isFuture ? [] : activityMap.get(key) || [];
      const count = files.length;

      if (!isFuture) {
        totalEdits += count;
        if (count > 0) {
          activeDays++;
          latestActiveKey = key;
          run++;
          if (run > longestStreak) longestStreak = run;
        } else {
          run = 0;
        }
      }

      let lvl = 0;
      if (count >= 7) lvl = 4;
      else if (count >= 4) lvl = 3;
      else if (count >= 2) lvl = 2;
      else if (count >= 1) lvl = 1;

      cells.push({ date: d, key, count, files, lvl, isFuture });
    }

    if (!this.selectedHeatmapDay && latestActiveKey) {
      this.selectedHeatmapDay = latestActiveKey;
    }

    const topBar = card.createDiv({ cls: "sbh-heatmap-top" });
    const stats = topBar.createDiv({ cls: "sbh-heatmap-stats" });
    const chip1 = stats.createSpan({ cls: "sbh-stat-chip" });
    chip1.appendText(`近 ${weeks} 周 `);
    chip1.createEl("strong", { text: `${activeDays}` });
    chip1.appendText(" 天活跃");

    const chip2 = stats.createSpan({ cls: "sbh-stat-chip" });
    chip2.appendText("最长连续 ");
    chip2.createEl("strong", { text: `${longestStreak}` });
    chip2.appendText(" 天");

    const legend = topBar.createDiv({ cls: "sbh-heatmap-legend" });
    legend.createSpan({ text: "少" });
    for (let l = 0; l <= 4; l++) legend.createSpan({ cls: `sbh-legend-sq sbh-lvl-${l}` });
    legend.createSpan({ text: "多" });

    const scrollWrap = card.createDiv({ cls: "sbh-heatmap-scroll" });
    const inner = scrollWrap.createDiv({ cls: "sbh-heatmap-wrap" });
    inner.style.setProperty("--sbh-weeks", String(weeks));

    const monthsRow = inner.createDiv({ cls: "sbh-heatmap-months" });
    let lastMonth = -1;
    for (let w = 0; w < weeks; w++) {
      const colDate = cells[w * 7].date;
      const m = colDate.getMonth();
      const lbl = monthsRow.createSpan();
      if (m !== lastMonth && (w === 0 || colDate.getDate() <= 7)) {
        lbl.textContent = MONTHS_SHORT[m];
        lastMonth = m;
      }
    }

    const body = inner.createDiv({ cls: "sbh-heatmap-body" });
    const dows = body.createDiv({ cls: "sbh-heatmap-dows" });
    ["M", "", "W", "", "F", "", "S"].forEach((t) => dows.createSpan({ text: t }));

    const grid = body.createDiv({ cls: "sbh-heatmap-grid" });
    const detailContainer = card.createDiv();
    detailContainer.style.marginTop = "auto";

    const renderDetail = (dayKey) => {
      detailContainer.empty();
      if (!dayKey) return;
      const list = activityMap.get(dayKey) || [];
      const box = detailContainer.createDiv({ cls: "sbh-heatmap-detail" });
      const dh = box.createDiv({ cls: "sbh-heatmap-detail-head" });
      const dObj = parseDateKey(dayKey);
      dh.createSpan({ text: `${dayKey} (${WD_CN[dObj.getDay()]}) · 共修改 ${list.length} 篇` });

      const notesWrap = box.createDiv({ cls: "sbh-heatmap-notes" });
      if (!list.length) {
        notesWrap.createSpan({ cls: "sbh-eyebrow", text: "这一天没有笔记修改记录" });
        return;
      }
      for (const path of list.slice(0, 14)) {
        const basename = path.split("/").pop().replace(/\.md$/i, "");
        const btn = notesWrap.createEl("button", { cls: "sbh-pill", text: basename, attr: { title: path } });
        btn.addEventListener("click", (evt) => {
          void this.plugin.openPath(path, evt.metaKey || evt.ctrlKey || this.plugin.settings.openNoteInNewTab);
        });
      }
    };

    for (const c of cells) {
      const sq = grid.createEl("button", {
        cls: `sbh-cell sbh-lvl-${c.lvl}${c.isFuture ? " is-future" : ""}${this.selectedHeatmapDay === c.key ? " is-active" : ""}`,
        attr: {
          title: c.isFuture ? c.key : `${c.key} · ${c.count} 篇修改`,
          "aria-label": `${c.key} ${c.count} notes modified`,
        },
      });
      if (!c.isFuture) {
        sq.addEventListener("click", () => {
          this.selectedHeatmapDay = c.key;
          grid.querySelectorAll(".sbh-cell").forEach((el) => el.removeClass("is-active"));
          sq.addClass("is-active");
          renderDetail(this.selectedHeatmapDay);
        });
      }
    }

    window.requestAnimationFrame(() => {
      scrollWrap.scrollLeft = scrollWrap.scrollWidth;
    });

    if (this.selectedHeatmapDay) renderDetail(this.selectedHeatmapDay);
  }

  /* ==================== ROW 2 LEFT: INTERACTIVE CALENDAR ==================== */
  renderCalendarCard(row, spanCls, activityMap) {
    const card = row.createEl("article", { cls: `sbh-paper sbh-sheet ${spanCls}`.trim() });
    const head = card.createDiv({ cls: "sbh-sheet-head" });
    head.createEl("h2", { text: "Calendar" });
    head.createEl("img", {
      cls: "sbh-head-sticker",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/star-silver.svg"), alt: "" },
    });

    const bar = card.createDiv({ cls: "sbh-cal-bar" });
    const monthLbl = bar.createDiv({ cls: "sbh-cal-month" });
    const nav = bar.createDiv({ cls: "sbh-arrows" });
    const prevM = nav.createEl("button", { cls: "sbh-round-btn", text: "‹" });
    const todayM = nav.createEl("button", { cls: "sbh-round-btn", text: "今天" });
    const nextM = nav.createEl("button", { cls: "sbh-round-btn", text: "›" });

    const calGrid = card.createDiv({ cls: "sbh-cal-grid" });
    const ticket = card.createDiv({ cls: "sbh-ticket" });

    const drawCalendar = () => {
      monthLbl.textContent = `${MONTHS_EN[this.calMonth]} ${this.calYear}`;
      calGrid.empty();
      ["M", "T", "W", "T", "F", "S", "S"].forEach((d) => calGrid.createDiv({ cls: "sbh-cal-dow", text: d }));

      const first = new Date(this.calYear, this.calMonth, 1);
      const offset = (first.getDay() + 6) % 7;
      const daysInMonth = new Date(this.calYear, this.calMonth + 1, 0).getDate();
      const todayKey = formatDateKey(new Date());

      for (let i = 0; i < offset; i++) calGrid.createDiv({ cls: "sbh-cal-cell empty" });
      for (let d = 1; d <= daysInMonth; d++) {
        const key = `${this.calYear}-${String(this.calMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        const dow = new Date(this.calYear, this.calMonth, d).getDay();
        const isWknd = dow === 0 || dow === 6;
        const hasEvent = (this.plugin.store.calendarEvents[key] || []).length > 0;
        const hasNote = (activityMap.get(key) || []).length > 0;
        const hasRoutine = dow === 3 || dow === 6;

        const btn = calGrid.createEl("button", {
          cls: `sbh-cal-cell${isWknd ? " weekend" : ""}${key === todayKey ? " today" : ""}${key === this.selectedCalDay ? " selected" : ""}`,
        });
        btn.createSpan({ text: String(d) });
        btn.createSpan({ cls: "sbh-cal-star", text: hasEvent || hasNote || hasRoutine ? "✦" : "" });
        btn.addEventListener("click", () => {
          this.selectedCalDay = key;
          drawCalendar();
        });
      }

      drawTicket();
    };

    const drawTicket = () => {
      ticket.empty();
      const dObj = parseDateKey(this.selectedCalDay);
      const dow = dObj.getDay();
      const events = this.plugin.store.calendarEvents[this.selectedCalDay] || [];
      const dayNotes = activityMap.get(this.selectedCalDay) || [];

      const top = ticket.createDiv({ cls: "sbh-ticket-top" });
      top.createSpan({ text: `${this.selectedCalDay} · ${WD_CN[dow]}` });
      const diaryBtn = top.createEl("button", {
        cls: "sbh-pill",
        text: "打开日记 ↗",
        attr: { type: "button" },
      });
      diaryBtn.style.padding = "2px 9px";
      diaryBtn.style.fontSize = "11px";
      diaryBtn.addEventListener("click", (evt) => {
        evt.preventDefault();
        evt.stopPropagation();
        void this.plugin.openOrCreateDailyNote(this.selectedCalDay);
      });

      const list = ticket.createDiv({ cls: "sbh-memo-list" });
      events.forEach((txt, idx) => {
        const r = list.createDiv({ cls: "sbh-memo-row" });
        r.createSpan({ text: txt });
        const del = r.createEl("button", { cls: "sbh-del", text: "×" });
        del.addEventListener("click", () => {
          events.splice(idx, 1);
          if (!events.length) delete this.plugin.store.calendarEvents[this.selectedCalDay];
          void this.plugin.saveAllData();
          drawCalendar();
        });
      });

      if (dayNotes.length) {
        dayNotes.slice(0, 3).forEach((path) => {
          const basename = path.split("/").pop().replace(/\.md$/i, "");
          const r = list.createDiv({ cls: "sbh-memo-row is-note" });
          r.createSpan({ text: `✧ 修改笔记：${basename}` });
          r.createSpan({ text: "↗" });
          r.addEventListener("click", (evt) => {
            void this.plugin.openPath(path, evt.metaKey || evt.ctrlKey || this.plugin.settings.openNoteInNewTab);
          });
        });
      }

      if (!events.length && !dayNotes.length) {
        const empty = list.createDiv({ cls: "sbh-eyebrow", text: "暂无安排" });
        empty.style.padding = "2px";
      }

      const form = ticket.createEl("form", { cls: "sbh-input-row" });
      const inp = form.createEl("input", {
        cls: "sbh-input",
        attr: { type: "text", placeholder: "添加当日安排…" },
      });
      const add = form.createEl("button", { cls: "sbh-add-btn", text: "+", attr: { type: "submit" } });
      form.addEventListener("submit", (evt) => {
        evt.preventDefault();
        const val = inp.value.trim();
        if (!val) return;
        if (!this.plugin.store.calendarEvents[this.selectedCalDay]) {
          this.plugin.store.calendarEvents[this.selectedCalDay] = [];
        }
        this.plugin.store.calendarEvents[this.selectedCalDay].push(val);
        void this.plugin.saveAllData();
        drawCalendar();
      });
    };

    prevM.addEventListener("click", () => {
      this.calMonth -= 1;
      if (this.calMonth < 0) {
        this.calMonth = 11;
        this.calYear -= 1;
      }
      drawCalendar();
    });
    nextM.addEventListener("click", () => {
      this.calMonth += 1;
      if (this.calMonth > 11) {
        this.calMonth = 0;
        this.calYear += 1;
      }
      drawCalendar();
    });
    todayM.addEventListener("click", () => {
      const n = new Date();
      this.calYear = n.getFullYear();
      this.calMonth = n.getMonth();
      this.selectedCalDay = formatDateKey(n);
      drawCalendar();
    });

    drawCalendar();
  }

  /* ==================== ROW 2 RIGHT: TO-DO LIST ==================== */
  renderTodoCard(row, spanCls) {
    const card = row.createEl("article", { cls: `sbh-paper sbh-sheet ${spanCls}`.trim() });
    const head = card.createDiv({ cls: "sbh-sheet-head" });
    head.createEl("h2", { text: "To-Do" });
    head.createEl("img", {
      cls: "sbh-head-sticker",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/shell-pearl.svg"), alt: "" },
    });

    const topRow = card.createDiv({ cls: "sbh-todo-top" });
    const tabsWrap = topRow.createDiv({ cls: "sbh-filters" });
    const progWrap = topRow.createDiv({ cls: "sbh-progress-inline" });
    const countSpan = progWrap.createSpan();
    const track = progWrap.createDiv({ cls: "sbh-bar-track" });
    const fill = track.createDiv({ cls: "sbh-bar-fill" });

    const listWrap = card.createDiv({ cls: "sbh-todo-list" });

    const drawTodos = () => {
      tabsWrap.empty();
      [
        ["all", "全部"],
        ["work", "Work"],
        ["post", "Shayla.ai"],
        ["life", "Life"],
      ].forEach(([id, label]) => {
        const b = tabsWrap.createEl("button", {
          cls: `sbh-filter-btn ${this.todoFilter === id ? "active" : ""}`,
          text: label,
        });
        b.addEventListener("click", () => {
          this.todoFilter = id;
          drawTodos();
        });
      });

      const todos = this.plugin.store.todos || [];
      const doneCount = todos.filter((t) => t.done).length;
      const pct = todos.length ? Math.round((doneCount / todos.length) * 100) : 0;
      countSpan.textContent = `${doneCount} / ${todos.length}`;
      fill.style.width = `${pct}%`;

      listWrap.empty();
      const visible = this.todoFilter === "all" ? todos : todos.filter((t) => t.cat === this.todoFilter);
      const tagMap = { work: "WORK", post: "SHAYLA", life: "LIFE" };

      if (!visible.length) {
        const em = listWrap.createDiv({ cls: "sbh-eyebrow", text: "这一栏都点亮啦 ✧" });
        em.style.textAlign = "center";
        em.style.padding = "22px 8px";
        return;
      }

      visible.forEach((todo) => {
        const item = listWrap.createDiv({ cls: `sbh-todo-item ${todo.done ? "is-done" : ""}` });
        const cb = item.createEl("input", { cls: "sbh-cb", attr: { type: "checkbox" } });
        cb.checked = !!todo.done;
        cb.addEventListener("change", () => {
          todo.done = cb.checked;
          void this.plugin.saveAllData();
          drawTodos();
        });

        const txtEl = item.createDiv({ cls: "sbh-todo-txt", text: todo.text });
        txtEl.addEventListener("dblclick", () => {
          const edit = item.createEl("input", { cls: "sbh-input", attr: { type: "text" } });
          edit.value = todo.text;
          txtEl.replaceWith(edit);
          edit.focus();
          const commit = () => {
            const v = edit.value.trim();
            if (v) todo.text = v;
            void this.plugin.saveAllData();
            drawTodos();
          };
          edit.addEventListener("blur", commit);
          edit.addEventListener("keydown", (e) => {
            if (e.key === "Enter") commit();
            if (e.key === "Escape") drawTodos();
          });
        });

        item.createSpan({ cls: "sbh-badge", text: tagMap[todo.cat] || "TODO" });
        const del = item.createEl("button", { cls: "sbh-del", text: "×", attr: { title: "删除" } });
        del.addEventListener("click", () => {
          this.plugin.store.todos = this.plugin.store.todos.filter((t) => t.id !== todo.id);
          void this.plugin.saveAllData();
          drawTodos();
        });
      });
    };

    const form = card.createEl("form", { cls: "sbh-input-row" });
    form.style.marginTop = "auto";
    const inp = form.createEl("input", {
      cls: "sbh-input",
      attr: { type: "text", placeholder: "添加待办…" },
    });
    const sel = form.createEl("select", { cls: "sbh-select" });
    [
      ["work", "Work"],
      ["post", "Shayla.ai"],
      ["life", "Life"],
    ].forEach(([val, text]) => sel.createEl("option", { value: val, text }));
    form.createEl("button", { cls: "sbh-add-btn", text: "+", attr: { type: "submit" } });

    form.addEventListener("submit", (evt) => {
      evt.preventDefault();
      const val = inp.value.trim();
      if (!val) return;
      this.plugin.store.todos.unshift({
        id: Date.now(),
        text: val,
        cat: sel.value,
        done: false,
      });
      void this.plugin.saveAllData();
      inp.value = "";
      drawTodos();
    });

    drawTodos();
  }

  /* ==================== ROW 3 LEFT: 7-DAY WEEKLY HABIT TRACKER ==================== */
  renderHabitCard(row, spanCls) {
    const card = row.createEl("article", { cls: `sbh-paper sbh-sheet ${spanCls}` });
    const head = card.createDiv({ cls: "sbh-sheet-head" });
    head.createEl("h2", { text: "Habits" });
    head.createEl("img", {
      cls: "sbh-head-sticker",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/bow-blue.svg"), alt: "" },
    });

    const weekBar = card.createDiv({ cls: "sbh-habit-bar" });
    const weekLbl = weekBar.createSpan({ cls: "sbh-week-lbl" });
    const weekNav = weekBar.createDiv({ cls: "sbh-arrows" });
    const prevW = weekNav.createEl("button", { cls: "sbh-round-btn", text: "‹" });
    const thisW = weekNav.createEl("button", { cls: "sbh-round-btn", text: "本周" });
    const nextW = weekNav.createEl("button", { cls: "sbh-round-btn", text: "›" });

    const table = card.createEl("table", { cls: "sbh-habit-table" });

    const form = card.createEl("form", { cls: "sbh-input-row" });
    form.style.marginBottom = "10px";
    const hInp = form.createEl("input", {
      cls: "sbh-input",
      attr: { type: "text", placeholder: "新增习惯…" },
    });
    form.createEl("button", { cls: "sbh-add-btn", text: "+", attr: { type: "submit" } });

    const foot = card.createDiv({ cls: "sbh-habit-foot" });
    const totalTxt = foot.createSpan({ cls: "sbh-eyebrow" });
    const track = foot.createDiv({ cls: "sbh-bar-track" });
    track.style.flex = "1";
    track.style.maxWidth = "260px";
    const fill = track.createDiv({ cls: "sbh-bar-fill" });

    const drawHabits = () => {
      const mon = getMondayOfWeek(new Date(), this.habitWeekOffset);
      const sun = new Date(mon);
      sun.setDate(mon.getDate() + 6);
      const weekKey = getIsoWeekKey(mon);
      weekLbl.textContent = `${weekKey} · ${formatDateKey(mon).slice(5)} ~ ${formatDateKey(sun).slice(5)}`;

      if (!this.plugin.store.habitWeeks[weekKey]) this.plugin.store.habitWeeks[weekKey] = {};
      const weekMap = this.plugin.store.habitWeeks[weekKey];
      const names = this.plugin.store.habitNames || [];

      table.empty();
      const thead = table.createEl("thead");
      const hRow = thead.createEl("tr");
      hRow.createEl("th", { text: "" });
      DSHORT.forEach((d) => hRow.createEl("th", { text: d }));
      hRow.createEl("th", { text: "" });

      const tbody = table.createEl("tbody");
      let totalDone = 0;
      const totalSlots = names.length * 7;

      names.forEach((name, hi) => {
        const tr = tbody.createEl("tr");
        const nameTd = tr.createEl("td");
        nameTd.appendText(`${name} `);
        const rmBtn = nameTd.createEl("button", { cls: "sbh-del", text: "×", attr: { title: "移除" } });
        rmBtn.style.fontSize = "12px";
        rmBtn.addEventListener("click", () => {
          this.plugin.store.habitNames.splice(hi, 1);
          void this.plugin.saveAllData();
          drawHabits();
        });

        let rowCount = 0;
        for (let di = 0; di < 7; di++) {
          const cellKey = `${name}::${di}`;
          const isOn = !!weekMap[cellKey];
          if (isOn) {
            rowCount++;
            totalDone++;
          }
          const td = tr.createEl("td");
          td.style.textAlign = "center";
          const st = td.createEl("button", {
            cls: `sbh-stamp ${isOn ? "is-on" : ""}`,
            text: isOn ? "✦" : "·",
            attr: { title: `${name} · ${DSHORT[di]}` },
          });
          st.addEventListener("click", () => {
            weekMap[cellKey] = !weekMap[cellKey];
            void this.plugin.saveAllData();
            drawHabits();
          });
        }
        tr.createEl("td", { text: `${rowCount}/7` });
      });

      const pct = totalSlots ? Math.round((totalDone / totalSlots) * 100) : 0;
      totalTxt.textContent = `${totalDone} / ${totalSlots} (${pct}%)`;
      fill.style.width = `${pct}%`;
    };

    prevW.addEventListener("click", () => {
      this.habitWeekOffset -= 1;
      drawHabits();
    });
    thisW.addEventListener("click", () => {
      this.habitWeekOffset = 0;
      drawHabits();
    });
    nextW.addEventListener("click", () => {
      this.habitWeekOffset += 1;
      drawHabits();
    });
    form.addEventListener("submit", (evt) => {
      evt.preventDefault();
      const val = hInp.value.trim();
      if (!val) return;
      if (!this.plugin.store.habitNames.includes(val)) {
        this.plugin.store.habitNames.push(val);
        void this.plugin.saveAllData();
      }
      hInp.value = "";
      drawHabits();
    });

    drawHabits();
  }

  /* ==================== ROW 4 LEFT: RECENT NOTES (2-COL) ==================== */
  renderRecentCard(row, spanCls) {
    const card = row.createEl("article", { cls: `sbh-paper sbh-sheet ${spanCls}` });
    const head = card.createDiv({ cls: "sbh-sheet-head" });
    head.createEl("h2", { text: "Recent" });
    head.createEl("img", {
      cls: "sbh-head-sticker",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/shell-blue.svg"), alt: "" },
    });

    const recentList = card.createDiv({ cls: "sbh-recent-list" });
    const recentFiles = this.plugin.app.vault
      .getMarkdownFiles()
      .filter((f) => !this.plugin.searchEngine.isExcluded(f.path))
      .sort((a, b) => b.stat.mtime - a.stat.mtime)
      .slice(0, 8);

    for (const file of recentFiles) {
      const btn = recentList.createEl("button", { cls: "sbh-recent-item", attr: { title: file.path } });
      btn.createSpan({ cls: "sbh-recent-name", text: file.basename });
      btn.createSpan({ cls: "sbh-recent-time", text: formatRelativeTime(file.stat.mtime) });
      btn.addEventListener("click", (evt) => {
        void this.plugin.openFile(file, evt.metaKey || evt.ctrlKey || this.plugin.settings.openNoteInNewTab);
      });
    }
  }

  /* ==================== ROW 4 RIGHT: QUICK SCRATCHPAD ==================== */
  renderScratchCard(row, spanCls) {
    const card = row.createEl("article", { cls: `sbh-paper sbh-sheet ${spanCls}` });
    const head = card.createDiv({ cls: "sbh-sheet-head" });
    head.createEl("h2", { text: "Notes" });
    head.createEl("img", {
      cls: "sbh-head-sticker",
      attr: { src: this.plugin.pluginAssetUrl("assets/stickers/star-silver.svg"), alt: "" },
    });

    const area = card.createEl("textarea", {
      cls: "sbh-scratch",
      attr: { placeholder: "随手记下临时想法…" },
    });
    area.value = this.plugin.store.scratch || "";
    const saveScratch = debounce(() => {
      this.plugin.store.scratch = area.value;
      void this.plugin.saveAllData();
    }, 450, true);
    area.addEventListener("input", saveScratch);
  }

  /* ==================== CLOCK & LIGHTBOX ==================== */
  updateClock() {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const h = now.getHours();
    if (this.clockEl) {
      this.clockEl.textContent = `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())} ${WD_CN[now.getDay()]} · ${pad(h)}:${pad(now.getMinutes())}`;
    }
    if (this.greetEl) {
      let g = "Hello, Sheyla";
      if (h >= 5 && h < 12) g = "Good morning, Sheyla";
      else if (h >= 12 && h < 18) g = "Good afternoon, Sheyla";
      else g = "Good evening, Sheyla";
      this.greetEl.textContent = g;
    }
  }

  openLightbox(src, caption) {
    this.closeLightbox();
    const overlay = document.body.createDiv({ cls: "sbh-lightbox" });
    const card = overlay.createDiv({ cls: "sbh-lightbox-card" });
    card.createEl("img", { attr: { src, alt: caption || "" } });
    card.createDiv({ cls: "sbh-lightbox-cap", text: caption || "" });
    overlay.addEventListener("click", () => this.closeLightbox());
    card.addEventListener("click", (e) => e.stopPropagation());
    this.lightboxEl = overlay;
  }

  closeLightbox() {
    if (this.lightboxEl) {
      this.lightboxEl.remove();
      this.lightboxEl = null;
    }
  }
}

/* ==========================================================================
   OBSIDIAN SETTINGS TAB (设置 → 社区插件 → Sheyla Blue Home)
   ========================================================================== */
class SheylaBlueHomeSettingTab extends PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass("sbh-settings");

    containerEl.createEl("h2", { text: "Sheyla Blue Home · 冰蓝手帐工作台设置" });

    const banner = containerEl.createDiv({ cls: "sbh-settings-banner" });
    banner.appendText("所有开关与模块配置均保存在插件数据中；修改后立即同步到工作台。");
    const openBtn = banner.createEl("button", { text: "打开工作台 ↗" });
    openBtn.style.marginLeft = "12px";
    openBtn.addEventListener("click", () => {
      this.app.setting?.close?.();
      void this.plugin.activateView();
    });

    containerEl.createEl("h3", { text: "启动与标签页行为" });

    new Setting(containerEl)
      .setName("启动 Obsidian 时自动打开工作台")
      .setDesc("启动后第一眼自动显示 Blue Sticker Diary 工作台。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.openOnStartup).onChange(async (v) => {
          this.plugin.settings.openOnStartup = v;
          await this.plugin.saveAllData();
        })
      );

    new Setting(containerEl)
      .setName("新空白标签页自动替换为工作台")
      .setDesc("按 ⌘T 新建空白页时自动展示工作台，类似 Carrot Home。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.replaceNewTabs).onChange(async (v) => {
          this.plugin.settings.replaceNewTabs = v;
          await this.plugin.saveAllData();
        })
      );

    new Setting(containerEl)
      .setName("打开工作台时自动聚焦搜索框")
      .setDesc("仅桌面端生效，打开工作台后即可直接打字搜索笔记。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.focusSearchOnOpen).onChange(async (v) => {
          this.plugin.settings.focusSearchOnOpen = v;
          await this.plugin.saveAllData();
        })
      );

    new Setting(containerEl)
      .setName("默认在新标签页打开笔记")
      .setDesc("开启后点击工作台中的笔记链接将在新标签页打开，保留工作台常驻。")
      .addToggle((t) =>
        t.setValue(this.plugin.settings.openNoteInNewTab).onChange(async (v) => {
          this.plugin.settings.openNoteInNewTab = v;
          await this.plugin.saveAllData();
        })
      );

    containerEl.createEl("h3", { text: "外观、照片与日记" });

    new Setting(containerEl)
      .setName("工作台标题")
      .addText((t) =>
        t.setValue(this.plugin.settings.homeTitle).onChange(async (v) => {
          this.plugin.settings.homeTitle = v.trim() || DEFAULT_SETTINGS.homeTitle;
          await this.plugin.saveAllData();
          this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("首页大合照图片路径（留空使用内置 NewJeans 合影）")
      .setDesc("可填写 Vault 内的任意图片路径，如 Attachment/xxx.jpg")
      .addText((t) =>
        t.setPlaceholder("留空使用内置冰蓝占位图，或填写 Vault 内图片路径").setValue(this.plugin.settings.groupPhotoPath).onChange(async (v) => {
          this.plugin.settings.groupPhotoPath = v.trim();
          await this.plugin.saveAllData();
          this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("首页小人像图片路径（留空使用内置 NewJeans 人像）")
      .addText((t) =>
        t.setPlaceholder("留空使用内置冰蓝占位图，或填写 Vault 内图片路径").setValue(this.plugin.settings.portraitPhotoPath).onChange(async (v) => {
          this.plugin.settings.portraitPhotoPath = v.trim();
          await this.plugin.saveAllData();
          this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("日记存放目录")
      .setDesc("点击日历「打开日记」时按 目录/YYYY/YYYY-MM-DD.md 自动打开或新建。")
      .addText((t) =>
        t.setValue(this.plugin.settings.dailyNoteFolder).onChange(async (v) => {
          this.plugin.settings.dailyNoteFolder = v.trim() || DEFAULT_SETTINGS.dailyNoteFolder;
          await this.plugin.saveAllData();
        })
      );

    containerEl.createEl("h3", { text: "搜索与热力图" });

    new Setting(containerEl)
      .setName("笔记修改热力图显示周数")
      .setDesc("GitHub 风格冰蓝方块的时间跨度。")
      .addDropdown((d) =>
        d
          .addOption("20", "近 20 周")
          .addOption("28", "近 28 周（推荐）")
          .addOption("36", "近 36 周")
          .addOption("44", "近 44 周")
          .addOption("52", "近 52 周（全年）")
          .setValue(String(this.plugin.settings.heatmapWeeks || 28))
          .onChange(async (v) => {
            this.plugin.settings.heatmapWeeks = Number(v);
            await this.plugin.saveAllData();
            this.plugin.refreshViews();
          })
      );

    new Setting(containerEl)
      .setName("忽略的目录（逗号分隔）")
      .setDesc("搜索与热力图都会跳过这些目录。")
      .addText((t) =>
        t.setValue(this.plugin.settings.excludedFolders).onChange(async (v) => {
          this.plugin.settings.excludedFolders = v;
          this.plugin.searchEngine.invalidate();
          await this.plugin.saveAllData();
          this.plugin.refreshViews();
        })
      );

    containerEl.createEl("h3", { text: "BLUE NOTES MP3 音乐与专注" });

    new Setting(containerEl)
      .setName("自定义音乐文件夹（留空播放内置 5 首 NewJeans 原曲）")
      .setDesc("填写 Vault 内的音频文件夹路径，将自动加载其中全部 .mp3/.m4a/.wav/.ogg/.flac。")
      .addText((t) =>
        t.setPlaceholder("留空使用内置 NewJeans 歌单").setValue(this.plugin.settings.musicFolder).onChange(async (v) => {
          this.plugin.settings.musicFolder = v.trim();
          await this.plugin.saveAllData();
          this.plugin.audio.refreshPlaylist();
          this.plugin.refreshViews();
        })
      );

    new Setting(containerEl)
      .setName("默认音量")
      .addSlider((s) =>
        s
          .setLimits(0, 100, 1)
          .setValue(this.plugin.settings.musicVolume)
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.plugin.settings.musicVolume = v;
            this.plugin.audio.setVolume(v);
            await this.plugin.saveAllData();
          })
      );

    new Setting(containerEl)
      .setName("单轮专注时长（分钟）")
      .addSlider((s) =>
        s
          .setLimits(5, 60, 5)
          .setValue(this.plugin.settings.focusMinutes || 25)
          .setDynamicTooltip()
          .onChange(async (v) => {
            this.plugin.settings.focusMinutes = v;
            this.plugin.audio.resetFocus();
            await this.plugin.saveAllData();
          })
      );

    containerEl.createEl("h3", { text: "工作台模块显示开关" });
    const modules = [
      ["showCollageCard", "NewJeans 首页照片拼贴 & 心情卡"],
      ["showMusicCard", "BLUE NOTES MP3 音乐播放器"],
      ["showHeatmapCard", "GitHub 风格笔记修改热力图"],
      ["showCalendarCard", "互动月历 & 当日日记"],
      ["showTodoCard", "To-Do List 待办清单"],
      ["showHabitCard", "7 天星标习惯打卡记录"],
      ["showRecentCard", "最近编辑笔记 & 随手便签"],
    ];
    for (const [key, label] of modules) {
      new Setting(containerEl).setName(label).addToggle((t) =>
        t.setValue(this.plugin.settings[key] !== false).onChange(async (v) => {
          this.plugin.settings[key] = v;
          await this.plugin.saveAllData();
          this.plugin.refreshViews();
        })
      );
    }

    containerEl.createEl("h3", { text: "顶部快捷笔记入口" });
    const scList = containerEl.createDiv();
    const renderShortcuts = () => {
      scList.empty();
      (this.plugin.settings.shortcuts || []).forEach((sc, idx) => {
        const row = scList.createDiv({ cls: "sbh-settings-shortcut-row" });
        const nameIn = row.createEl("input", { attr: { type: "text", placeholder: "按钮名称" } });
        nameIn.value = sc.label || "";
        const pathIn = row.createEl("input", { attr: { type: "text", placeholder: "笔记路径（如 Plans/Weekly Plan.md）" } });
        pathIn.value = sc.path || "";
        nameIn.addEventListener("change", async () => {
          sc.label = nameIn.value.trim();
          await this.plugin.saveAllData();
          this.plugin.refreshViews();
        });
        pathIn.addEventListener("change", async () => {
          sc.path = pathIn.value.trim();
          await this.plugin.saveAllData();
          this.plugin.refreshViews();
        });
        const rm = row.createEl("button", { text: "删除" });
        rm.addEventListener("click", async () => {
          this.plugin.settings.shortcuts.splice(idx, 1);
          await this.plugin.saveAllData();
          this.plugin.refreshViews();
          renderShortcuts();
        });
      });
    };
    renderShortcuts();

    new Setting(containerEl).addButton((b) =>
      b.setButtonText("+ 新增快捷入口").onClick(async () => {
        this.plugin.settings.shortcuts.push({ label: "新入口", path: "" });
        await this.plugin.saveAllData();
        renderShortcuts();
      })
    );
  }
}

/* ==========================================================================
   PLUGIN ENTRYPOINT
   ========================================================================== */
module.exports = class SheylaBlueHomePlugin extends Plugin {
  async onload() {
    this.unloaded = false;
    this.layoutReady = false;
    this.suppressReplaceTab = false;
    await this.loadAllData();

    addIcon(
      RIBBON_ICON_ID,
      `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg">
        <circle cx="50" cy="50" r="42" stroke="currentColor" stroke-width="7"/>
        <circle cx="50" cy="50" r="14" stroke="currentColor" stroke-width="6"/>
        <path d="M50 8 A42 42 0 0 1 92 50" stroke="currentColor" stroke-width="7" stroke-linecap="round" opacity="0.45"/>
        <circle cx="50" cy="50" r="4" fill="currentColor"/>
      </svg>`
    );

    this.searchEngine = new VaultSearchEngine(this);
    this.audio = new BlueAudioController(this);
    this.audio.refreshPlaylist();

    this.registerView(VIEW_TYPE_BLUE_HOME, (leaf) => new BlueHomeView(leaf, this));

    this.addRibbonIcon(RIBBON_ICON_ID, "打开 Sheyla Blue Home 工作台", () => {
      void this.activateView();
    });

    this.addCommand({
      id: "open-blue-home",
      name: "打开 Blue Sticker Diary 工作台",
      callback: () => void this.activateView(),
    });
    this.addCommand({
      id: "new-note-from-home",
      name: "快速新建笔记",
      callback: () => void this.createNewNote(),
    });
    this.addCommand({
      id: "open-today-diary",
      name: "打开今日日记",
      callback: () => void this.openOrCreateDailyNote(formatDateKey(new Date())),
    });
    this.addCommand({
      id: "toggle-blue-music",
      name: "播放 / 暂停 BLUE NOTES MP3 音乐",
      callback: () => void this.audio.togglePlay(),
    });

    this.addSettingTab(new SheylaBlueHomeSettingTab(this.app, this));

    // Replace empty new tabs if enabled (guarded so programmatic note opens are never hijacked)
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", (leaf) => {
        if (!leaf || !this.settings.replaceNewTabs || this.suppressReplaceTab) return;
        const st = leaf.getViewState();
        if (st && st.type === "empty") {
          void leaf.setViewState({ type: VIEW_TYPE_BLUE_HOME, active: true });
        }
      })
    );

    // Track real-time vault edits for Heatmap & Search Index
    const debouncedRefresh = debounce(() => {
      if (!this.unloaded) this.refreshViews();
    }, 900, true);

    this.register(() => debouncedRefresh.cancel());

    const recordActivity = (file) => {
      // Ignore Obsidian's initial vault hydration "create" storm before workspace is settled
      if (!this.layoutReady) return;
      if (!(file instanceof TFile) || file.extension !== "md") return;
      if (this.searchEngine.isExcluded(file.path)) return;
      this.searchEngine.invalidate(file.path);
      const dayKey = formatDateKey(new Date());
      if (!this.store.activityLog[dayKey]) this.store.activityLog[dayKey] = [];
      if (!this.store.activityLog[dayKey].includes(file.path)) {
        this.store.activityLog[dayKey].push(file.path);
        void this.saveAllData();
      }
      debouncedRefresh();
    };

    this.registerEvent(this.app.vault.on("modify", recordActivity));
    this.registerEvent(this.app.vault.on("create", recordActivity));
    this.registerEvent(
      this.app.vault.on("delete", (file) => {
        if (file instanceof TFile) this.searchEngine.invalidate(file.path);
        if (this.layoutReady) debouncedRefresh();
      })
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        this.searchEngine.invalidate(oldPath);
        if (file instanceof TFile) this.searchEngine.invalidate(file.path);
        if (this.layoutReady) debouncedRefresh();
      })
    );

    this.app.workspace.onLayoutReady(() => {
      this.audio.refreshPlaylist();
      if (this.settings.openOnStartup) {
        void this.activateView();
      }
      // Enable live create/modify recording only after startup vault scan settles
      window.setTimeout(() => {
        if (!this.unloaded) this.layoutReady = true;
      }, 1500);
    });
  }

  onunload() {
    this.unloaded = true;
    if (this.audio) this.audio.destroy();
  }

  pluginAssetRelPath(relPath) {
    const dir = this.manifest.dir || `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    return normalizePath(`${dir}/${relPath}`);
  }

  pluginAssetUrl(relPath) {
    return this.app.vault.adapter.getResourcePath(this.pluginAssetRelPath(relPath));
  }

  resolvePhotoUrl(customVaultPath, fallbackPluginRel) {
    const clean = (customVaultPath || "").trim();
    if (clean) {
      const f = this.app.vault.getAbstractFileByPath(normalizePath(clean));
      if (f instanceof TFile) return this.app.vault.getResourcePath(f);
      return this.app.vault.adapter.getResourcePath(normalizePath(clean));
    }
    return this.pluginAssetUrl(fallbackPluginRel);
  }

  async loadAllData() {
    const raw = (await this.loadData().catch(() => null)) || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, raw.settings || {});
    if (!Array.isArray(this.settings.shortcuts)) {
      this.settings.shortcuts = DEFAULT_SETTINGS.shortcuts.map((x) => ({ ...x }));
    }
    this.store = Object.assign({}, DEFAULT_STORE, raw.store || {});
    if (!Array.isArray(this.store.todos)) this.store.todos = DEFAULT_STORE.todos.map((x) => ({ ...x }));
    if (!Array.isArray(this.store.habitNames)) this.store.habitNames = [...DEFAULT_STORE.habitNames];
    if (!this.store.calendarEvents || typeof this.store.calendarEvents !== "object") this.store.calendarEvents = {};
    if (!this.store.habitWeeks || typeof this.store.habitWeeks !== "object") this.store.habitWeeks = {};
    if (!this.store.activityLog || typeof this.store.activityLog !== "object") this.store.activityLog = {};
    if (!this.store.focusStats || typeof this.store.focusStats !== "object") this.store.focusStats = {};
  }

  async saveAllData() {
    await this.saveData({
      settings: this.settings,
      store: this.store,
    });
  }

  computeActivityMap() {
    // Merge all vault markdown mtime + persistent activityLog (deduplicated per day)
    const map = new Map();
    const add = (dayKey, path) => {
      let set = map.get(dayKey);
      if (!set) {
        set = new Set();
        map.set(dayKey, set);
      }
      set.add(path);
    };

    for (const file of this.app.vault.getMarkdownFiles()) {
      if (this.searchEngine.isExcluded(file.path)) continue;
      const dayKey = formatDateKey(new Date(file.stat.mtime));
      add(dayKey, file.path);
    }

    for (const [dayKey, paths] of Object.entries(this.store.activityLog || {})) {
      if (!Array.isArray(paths) || paths.length > 200) continue;
      for (const p of paths) {
        if (typeof p === "string" && !this.searchEngine.isExcluded(p)) add(dayKey, p);
      }
    }

    const result = new Map();
    for (const [dayKey, set] of map.entries()) {
      result.set(dayKey, Array.from(set));
    }
    return result;
  }

  refreshViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_BLUE_HOME)) {
      if (leaf.view instanceof BlueHomeView) {
        leaf.view.render();
      }
    }
  }

  async activateView() {
    const { workspace } = this.app;
    const existing = workspace.getLeavesOfType(VIEW_TYPE_BLUE_HOME);
    if (existing.length > 0) {
      workspace.revealLeaf(existing[0]);
      return;
    }
    const leaf = workspace.getLeaf(true);
    await leaf.setViewState({ type: VIEW_TYPE_BLUE_HOME, active: true });
    workspace.revealLeaf(leaf);
  }

  async openFile(file, inNewTab = false) {
    if (!(file instanceof TFile)) return;
    this.suppressReplaceTab = true;
    try {
      const leaf = this.app.workspace.getLeaf(inNewTab ? "tab" : false);
      await leaf.openFile(file);
      this.app.workspace.setActiveLeaf(leaf, { focus: true });
    } finally {
      window.setTimeout(() => {
        this.suppressReplaceTab = false;
      }, 180);
    }
  }

  async openPath(targetPath, inNewTab = false) {
    const clean = normalizePath(targetPath);
    const file =
      this.app.vault.getAbstractFileByPath(clean) ||
      this.app.vault.getAbstractFileByPath(`${clean}.md`);
    if (file instanceof TFile) {
      await this.openFile(file, inNewTab);
    } else {
      this.suppressReplaceTab = true;
      try {
        await this.app.workspace.openLinkText(clean, "", inNewTab);
      } finally {
        window.setTimeout(() => {
          this.suppressReplaceTab = false;
        }, 180);
      }
    }
  }

  async ensureFolderRecursive(folderPath) {
    const parts = normalizePath(folderPath).split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!this.app.vault.getAbstractFileByPath(current)) {
        try {
          await this.app.vault.createFolder(current);
        } catch {
          // Folder might already exist on disk with different normalization
        }
      }
    }
  }

  async createNewNote() {
    try {
      const parent = this.app.fileManager.getNewFileParent("");
      const folder = parent instanceof TFolder ? parent : this.app.vault.getRoot();
      const stamp = formatDateKey(new Date());
      let name = `Untitled ${stamp}.md`;
      let idx = 1;
      while (this.app.vault.getAbstractFileByPath(normalizePath(`${folder.path}/${name}`))) {
        idx++;
        name = `Untitled ${stamp} ${idx}.md`;
      }
      const fullPath = normalizePath(folder.path ? `${folder.path}/${name}` : name);
      const file = await this.app.vault.create(fullPath, "");
      await this.openFile(file, true);
    } catch (err) {
      new Notice(`新建笔记失败：${err.message || err}`);
    }
  }

  async openOrCreateDailyNote(dayKey) {
    try {
      const year = dayKey.slice(0, 4);
      const base = normalizePath(this.settings.dailyNoteFolder || DEFAULT_SETTINGS.dailyNoteFolder);
      const folderPath = normalizePath(`${base}/${year}`);
      const filePath = normalizePath(`${folderPath}/${dayKey}.md`);

      // 1. Exact path match
      let file = this.app.vault.getAbstractFileByPath(filePath);

      // 2. Fallback: find existing daily note matching `${dayKey}.md` under dailyNoteFolder (handles NFC/NFD paths)
      if (!(file instanceof TFile)) {
        const baseNorm = base.normalize("NFC").toLowerCase();
        const found = this.app.vault.getMarkdownFiles().find((f) => {
          const pNorm = f.path.normalize("NFC").toLowerCase();
          return f.basename === dayKey && pNorm.startsWith(`${baseNorm}/`);
        });
        if (found) file = found;
      }

      // 3. Create cleanly if not found yet
      if (!(file instanceof TFile)) {
        await this.ensureFolderRecursive(folderPath);
        file = await this.app.vault.create(filePath, `# ${dayKey}\n\n`);
        new Notice(`已新建日记：${dayKey}.md`);
      }

      await this.openFile(file, true);
    } catch (err) {
      console.error("[Sheyla Blue Home] openOrCreateDailyNote failed:", err);
      new Notice(`打开日记失败：${err && err.message ? err.message : String(err)}`);
    }
  }

  openSettings() {
    if (this.app.setting) {
      this.app.setting.open();
      this.app.setting.openTabById(this.manifest.id);
    }
  }
};
