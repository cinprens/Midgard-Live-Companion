import { BaseWindow, screen, type Rectangle, type WebContentsView } from 'electron';
import type { TaskbarOptions } from '../src/shared/types';

const defaults: TaskbarOptions = { pinned: true, orientation: 'horizontal' };

export function mainWindowSize(area: Rectangle) {
  const width = area.width > 0 ? Math.min(1480, area.width) : 1480;
  const height = area.height > 0 ? Math.min(980, area.height) : 980;
  return {
    width, height, minWidth: Math.min(1100, width), minHeight: Math.min(720, height),
  };
}

function fitMainWindow(win: BaseWindow, bounds = win.getBounds()) {
  const area = screen.getDisplayMatching(bounds).workArea;
  if (area.width <= 0 || area.height <= 0) return;
  const {minWidth, minHeight} = mainWindowSize(area);
  win.setMinimumSize(minWidth, minHeight);
  if (win.isFullScreen() || win.isMinimized() || win.isMaximized()) return;
  const width = Math.min(Math.max(minWidth, bounds.width), area.width);
  const height = Math.min(Math.max(minHeight, bounds.height), area.height);
  const x = Math.min(Math.max(bounds.x, area.x), area.x + area.width - width);
  const y = Math.min(Math.max(bounds.y, area.y), area.y + area.height - height);
  const current = win.getBounds();
  if (current.x !== x || current.y !== y || current.width !== width || current.height !== height)
    win.setBounds({x, y, width, height});
}

// AppKit completes a native full-screen Space transition asynchronously.
function changeMacFullScreen(win: BaseWindow, enabled: boolean): Promise<void> {
  if (win.isFullScreen() === enabled) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      win.off('enter-full-screen', done);
      win.off('leave-full-screen', done);
      win.off('closed', closed);
    };
    const done = () => { cleanup(); resolve(); };
    const closed = () => { cleanup(); reject(new Error('Pencere kapatıldı.')); };
    const timer = setTimeout(() => {
      cleanup();
      if (!win.isDestroyed() && win.isFullScreen() === enabled) resolve();
      else reject(new Error('macOS tam ekran geçişini tamamlayamadı.'));
    }, 5000);
    if (enabled) win.once('enter-full-screen', done);
    else win.once('leave-full-screen', done);
    win.once('closed', closed);
    try { win.setFullScreen(enabled); } catch (error) { cleanup(); reject(error); }
  });
}

export function readTaskbarOptions(value: unknown): TaskbarOptions {
  if (!value || typeof value !== 'object') return { ...defaults };
  const saved = value as Partial<TaskbarOptions>;
  return {
    pinned: typeof saved.pinned === 'boolean' ? saved.pinned : defaults.pinned,
    orientation: saved.orientation === 'vertical' ? 'vertical' : 'horizontal',
  };
}

export class TaskbarWindow {
  private dock: BaseWindow | null = null;
  private macRestore: { bounds: Rectangle; maximized: boolean; fullScreen: boolean; onTop: boolean } | null = null;
  private transition: Promise<void> = Promise.resolve();
  private rows = 1;
  private detailHeight = 0;
  private lastBounds: Rectangle | null = null;
  private dragged = false;
  private settings: TaskbarOptions = { ...defaults };

  constructor(private readonly main: BaseWindow, private readonly view: WebContentsView, private readonly language: () => 'tr'|'en' = () => 'tr', private readonly platform = process.platform) {
    const contents = view.webContents;
    fitMainWindow(main);
    this.prepareHost(main);
    this.attachView(main);
    screen.on('display-added', this.displayChanged);
    screen.on('display-removed', this.displayChanged);
    screen.on('display-metrics-changed', this.displayChanged);
    main.on('restore', this.displayChanged);
    main.on('leave-full-screen', this.displayChanged);
    if (this.platform === 'darwin') {
      let displayId = screen.getDisplayMatching(main.getBounds()).id;
      main.on('moved', () => {
        const current = screen.getDisplayMatching(main.getBounds()).id;
        if (current === displayId) return;
        displayId = current;
        this.displayChanged();
      });
    }
    main.once('closed', () => {
      screen.off('display-added', this.displayChanged);
      screen.off('display-removed', this.displayChanged);
      screen.off('display-metrics-changed', this.displayChanged);
      const dock = this.dock;
      this.dock = null;
      if (dock && dock !== main && !dock.isDestroyed()) dock.destroy();
      // BaseWindow doesn't own the lifetime of a WebContentsView.
      if (!contents.isDestroyed()) contents.close();
    });
  }

  get active(): boolean { return this.dock !== null; }
  get host(): BaseWindow { return this.dock ?? this.main; }
  get options(): TaskbarOptions { return { ...this.settings }; }

  private displayChanged = (): void => {
    if (this.main.isDestroyed()) return;
    if (this.dock) this.align();
    else fitMainWindow(this.main);
  };

  private prepareHost(host: BaseWindow): void {
    const root = host.contentView;
    root.on('bounds-changed', () => {
      if (root.children.includes(this.view)) this.fitView(host);
    });
  }

  private fitView(host: BaseWindow): void {
    const [width, height] = host.getContentSize();
    this.view.setBounds({ x: 0, y: 0, width, height });
  }

  private attachView(host: BaseWindow): void {
    host.contentView.addChildView(this.view);
    this.fitView(host);
  }

  setOptions(next: TaskbarOptions): void {
    const previous = this.settings;
    this.settings = { ...next };
    const dock = this.dock;
    if (!dock) return;
    if (previous.pinned !== next.pinned) dock.setAlwaysOnTop(next.pinned);
    if (previous.orientation !== next.orientation) {
      this.dragged = false;
      this.lastBounds = null;
      this.align();
    }
  }

  setRows(characterCount: number): void {
    const rows = Math.max(1, characterCount);
    if (rows === this.rows) return;
    this.rows = rows;
    this.align();
  }

  setDetailHeight(height: number): void {
    if (!Number.isFinite(height) || height < 0) throw new Error('Görev çubuğu detay yüksekliği geçersiz.');
    const next = Math.ceil(height);
    if (!this.dock || next === this.detailHeight) return;
    this.detailHeight = next;
    this.align();
  }

  private align = (): void => {
    const dock = this.dock;
    if (!dock || dock.isDestroyed()) return;
    const bounds = dock.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    if (area.width <= 0 || area.height <= 0) return;
    const vertical = this.settings.orientation === 'vertical';
    const width = Math.min(vertical ? 392 : 1000, area.width);
    // The narrow roster has 2 DIP of padding on both ends, inside a 2 DIP frame.
    const fixed = width < 760 ? 42 : 58;
    const rowHeight = vertical ? 140 : width < 530 ? 114 : width < 760 ? 90 : 57;
    const limit = Math.max(3, Math.floor((area.height * (vertical ? 0.8 : 0.4) - fixed) / rowHeight));
    // macOS keeps the native title bar, including its drag surface, in compact mode.
    const titleBarHeight = dock === this.main ? bounds.height - dock.getContentSize()[1] : 0;
    const height = Math.min(area.height, titleBarHeight + fixed + Math.min(limit, this.rows) * rowHeight + this.detailHeight);
    if (this.lastBounds && (Math.abs(bounds.x - this.lastBounds.x) > 1 || Math.abs(bounds.y - this.lastBounds.y) > 1)) this.dragged = true;
    let x = vertical ? area.x + area.width - width : area.x + Math.floor((area.width - width) / 2);
    let y = vertical ? area.y + Math.floor((area.height - height) / 2) : area.y + area.height - height;
    if (this.dragged) {
      x = Math.min(Math.max(bounds.x, area.x), area.x + area.width - width);
      y = Math.min(Math.max(bounds.y, area.y), area.y + area.height - height);
    }
    this.lastBounds = { x, y, width, height };
    if (bounds.x === x && bounds.y === y && bounds.width === width && bounds.height === height) {
      if (dock.isResizable()) dock.setResizable(false);
      return;
    }
    // Windows fixes the minimum dimensions when resizability is turned off.
    dock.setResizable(true);
    dock.setMinimumSize(1, 1);
    dock.setBounds(this.lastBounds);
    dock.setResizable(false);
  };

  set(active: boolean): Promise<boolean> {
    const next = this.transition.then(() => this.applyMode(active));
    this.transition = next.then(() => {}, () => {});
    return next;
  }

  private async applyMode(active: boolean): Promise<boolean> {
    if (this.active === active) return active;
    if (this.main.isDestroyed()) throw new Error('Pencere kapatıldı.');
    if (this.platform === 'darwin') {
      if (active) await this.enterMacTaskbar();
      else await this.leaveMacTaskbar();
      return this.active;
    }
    if (active) {
      if (this.main.isFullScreen()) throw new Error('Görev çubuğu moduna geçmek için önce tam ekrandan çık.');
      const area = screen.getDisplayMatching(this.main.getBounds()).workArea;
      const dock = new BaseWindow({
        x: area.x, y: area.y, width: Math.min(392, area.width), height: Math.min(180, area.height),
        title: this.language() === 'en' ? 'MIDGARD LIVE — Hunting Party' : 'MIDGARD LIVE — Av Ekibi', frame: false, thickFrame: false, skipTaskbar: true,
        backgroundColor: '#17121e', show: false, maximizable: false, minimizable: false, fullscreenable: false,
      });
      this.dock = dock;
      this.detailHeight = 0;
      this.lastBounds = null;
      this.dragged = false;
      dock.once('closed', () => {
        if (this.dock !== dock) return;
        this.dock = null;
        if (!this.main.isDestroyed()) this.main.close();
      });
      try {
        dock.removeMenu();
        this.prepareHost(dock);
        this.align();
        dock.setAlwaysOnTop(this.settings.pinned);
        // Attach to a visible native surface before hiding the source window.
        dock.show();
        this.main.contentView.removeChildView(this.view);
        this.attachView(dock);
        this.main.hide();
        this.view.webContents.focus();
      } catch (error) {
        this.leave();
        throw error;
      }
    } else this.leave();
    return this.active;
  }

  private async enterMacTaskbar(): Promise<void> {
    const win = this.main;
    const fullScreen = win.isFullScreen();
    if (fullScreen) await changeMacFullScreen(win, false);
    // macOS can share one window. Keep its native ID and its attached renderer.
    this.macRestore = { bounds: win.getNormalBounds(), maximized: win.isMaximized(), fullScreen, onTop: win.isAlwaysOnTop() };
    this.dock = win;
    this.detailHeight = 0;
    this.lastBounds = null;
    this.dragged = false;
    try {
      if (this.macRestore.maximized) win.unmaximize();
      win.setFullScreenable(false);
      win.setMaximizable(false);
      win.setMinimumSize(1, 1);
      this.align();
      win.setAlwaysOnTop(this.settings.pinned);
      this.view.webContents.focus();
    } catch (error) {
      await this.leaveMacTaskbar();
      throw error;
    }
  }

  private async leaveMacTaskbar(): Promise<void> {
    const saved = this.macRestore;
    if (!saved) return;
    const win = this.main;
    this.dock = null;
    this.macRestore = null;
    win.setResizable(true);
    win.setMaximizable(true);
    win.setFullScreenable(true);
    win.setAlwaysOnTop(saved.onTop);
    fitMainWindow(win, saved.bounds);
    if (saved.maximized) win.maximize();
    this.view.webContents.focus();
    if (saved.fullScreen) await changeMacFullScreen(win, true);
  }

  private leave(): void {
    const dock = this.dock;
    if (!dock) return;
    fitMainWindow(this.main);
    this.main.show();
    dock.contentView.removeChildView(this.view);
    this.attachView(this.main);
    this.dock = null;
    dock.destroy();
    this.view.webContents.focus();
  }
}
