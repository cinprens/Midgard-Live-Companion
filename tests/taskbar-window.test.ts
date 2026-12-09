import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { screen } from 'electron';
import type { BaseWindowConstructorOptions, Rectangle, WebContentsView } from 'electron';
import { TaskbarWindow, mainWindowSize, readTaskbarOptions } from '../electron/taskbar-window';

const display = vi.hoisted(() => ({id: 1, workArea: {x: 0, y: 0, width: 1920, height: 1040}}));
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events');
  class RootView extends EventEmitter {
    children: object[] = [];
    addChildView(child: object) {
      this.removeChildView(child);
      this.children.push(child);
    }
    removeChildView(child: object) { this.children = this.children.filter(view => view !== child); }
  }
  return {
    BaseWindow: class extends EventEmitter {
      contentView = new RootView();
      bounds: Rectangle;
      visible = true;
      dead = false;
      onTop = false;
      maximized = false;
      fullScreen = false;
      fullScreenable = true;
      resizable = true;
      minimum = [1, 1];
      titleBarHeight = 0;
      restoredBounds: Rectangle | null = null;
      constructor(readonly creation: BaseWindowConstructorOptions) {
        super();
        this.bounds = {x: 0, y: 0, width: 1200, height: 800, ...creation} as Rectangle;
        this.visible = creation.show !== false;
      }
      getBounds() {return {...this.bounds};}
      getNormalBounds() {return {...(this.restoredBounds ?? this.bounds)};}
      getContentSize() {return [this.bounds.width, this.bounds.height - this.titleBarHeight];}
      isMinimized() {return false;}
      isAlwaysOnTop() {return this.onTop;}
      setMaximizable() {}
      setFullScreenable(value: boolean) {this.fullScreenable = value;}
      setFullScreen(value: boolean) {
        queueMicrotask(() => {
          this.fullScreen = value;
          this.emit(value ? 'enter-full-screen' : 'leave-full-screen');
        });
      }
      maximize() {this.restoredBounds = this.getBounds(); this.maximized = true; this.setBounds(display.workArea);}
      unmaximize() {this.maximized = false; if (this.restoredBounds) this.setBounds(this.restoredBounds); this.restoredBounds = null;}
      setBounds(value:Rectangle) {this.bounds = {...value}; this.contentView.emit('bounds-changed');}
      isFullScreen() {return this.fullScreen;}
      isMaximized() {return this.maximized;}
      setAlwaysOnTop(value:boolean) {this.onTop = value;}
      hide() {this.visible = false;} show() {this.visible = true;}
      destroy() {if (!this.dead) {this.dead = true; this.emit('closed');}}
      close() {this.destroy();} isDestroyed() {return this.dead;}
      removeMenu() {}
      isResizable() {return this.resizable;}
      setResizable(value: boolean) {this.resizable = value;}
      setMinimumSize(w: number, h: number) {this.minimum = [w, h];}
    },
    screen: Object.assign(new EventEmitter(), {getDisplayMatching: () => display}),
  };
});

interface Probe extends EventEmitter {
  creation: BaseWindowConstructorOptions;
  contentView: {children: object[]};
  visible: boolean;
  onTop: boolean;
  dead: boolean;
  fullScreen:boolean;
  fullScreenable:boolean;
  resizable:boolean;
  minimum:number[];
  titleBarHeight:number;
  maximized:boolean;
  maximize():void;
  unmaximize():void;
  setBounds(value:Rectangle):void;
  getBounds():Rectangle;
  close():void;
}

async function setup(platform: NodeJS.Platform = 'win32') {
  const electron = await import('electron');
  const normal = new electron.BaseWindow({x:120,y:90,width:1200,height:800});
  const contents = {focus: vi.fn(), close: vi.fn(), isDestroyed: () => false};
  const view = {webContents: contents, setBounds: vi.fn()};
  const mode = new TaskbarWindow(normal,view as unknown as WebContentsView, undefined, platform);
  return {normal:normal as unknown as Probe, mode, contents, view, host:()=>mode.host as unknown as Probe};
}

describe('native party taskbar host', () => {
  beforeEach(() => {screen.removeAllListeners(); display.id = 1; display.workArea = {x: 0, y: 0, width: 1920, height: 1040};});

  it('moves the same view into one visible frameless taskbar-free host and restores the main native window', async () => {
    const {normal,mode,contents,view,host}=await setup();
    const original=normal.getBounds();
    const normalRoot=normal.contentView;
    expect(normalRoot.children).toEqual([view]);
    mode.setRows(3); await mode.set(true);
    const dock=host();
    expect(dock.creation).toMatchObject({frame:false,thickFrame:false,skipTaskbar:true,show:false});
    expect(dock.visible).toBe(true); expect(normal.visible).toBe(false);
    expect(dock.contentView.children).toEqual([view]); expect(normalRoot.children).toEqual([]);
    expect(dock.getBounds()).toEqual({x:460,y:811,width:1000,height:229});
    expect(view.setBounds).toHaveBeenLastCalledWith({x:0,y:0,width:1000,height:229});
    normal.setBounds(original);
    expect(view.setBounds).toHaveBeenLastCalledWith({x:0,y:0,width:1000,height:229});
    expect(dock.onTop).toBe(true);
    mode.setDetailHeight(83.3);
    expect(dock.getBounds()).toEqual({x:460,y:727,width:1000,height:313});
    expect(view.setBounds).toHaveBeenLastCalledWith({x:0,y:0,width:1000,height:313});
    mode.setDetailHeight(0);
    mode.setRows(200);
    expect(dock.getBounds().height).toBeLessThanOrEqual(416);
    await mode.set(false);
    expect(normal.visible).toBe(true); expect(normal.contentView).toBe(normalRoot); expect(normalRoot.children).toEqual([view]);
    expect(dock.contentView.children).toEqual([]); expect(dock.dead).toBe(true);
    expect(view.setBounds).toHaveBeenLastCalledWith({x:0,y:0,width:original.width,height:original.height});
    expect(normal.getBounds()).toEqual(original); expect(contents.close).not.toHaveBeenCalled();
  });

  it('keeps pin and orientation independent and retains them when reentering', async () => {
    const {mode,host}=await setup();
    mode.setRows(3);await mode.set(true);
    mode.setOptions({pinned:false,orientation:'vertical'});
    expect(host().onTop).toBe(false);
    expect(host().getBounds()).toEqual({x:1528,y:289,width:392,height:462});
    const upright=host().getBounds();
    mode.setOptions({pinned:true,orientation:'vertical'});
    expect(host().getBounds()).toEqual(upright);
    await mode.set(false);await mode.set(true);
    expect(host().onTop).toBe(true);expect(host().getBounds()).toEqual(upright);
    mode.setOptions({pinned:true,orientation:'horizontal'});
    expect(host().getBounds().width).toBe(1000);
    expect(readTaskbarOptions(null)).toEqual({pinned:true,orientation:'horizontal'});
    expect(readTaskbarOptions({pinned:false,orientation:'other'})).toEqual({pinned:false,orientation:'horizontal'});
  });

  it('preserves a dragged position during expansion and clamps to a reduced work area',async()=>{
    const {mode,host}=await setup();mode.setRows(3);await mode.set(true);
    host().setBounds({...host().getBounds(),x:300,y:250});
    mode.setDetailHeight(40);
    expect(host().getBounds()).toMatchObject({x:300,y:250,height:269});
    display.workArea={x:-320,y:55,width:320,height:290};
    mode.setDetailHeight(1900);
    expect(host().getBounds()).toEqual(display.workArea);
    expect(()=>mode.setDetailHeight(NaN)).toThrow();
  });

  it('takes the normal close route for native dock close and releases its only WebContents once',async()=>{
    const {mode,normal,host,contents}=await setup();await mode.set(true);
    host().close();expect(normal.dead).toBe(true);expect(contents.close).toHaveBeenCalledTimes(1);
  });

  it('keeps a fullscreen main window visible if dock entry is unavailable',async()=>{
    const {mode,normal}=await setup();normal.fullScreen=true;
    await expect(mode.set(true)).rejects.toThrow(/tam ekran/);expect(normal.visible).toBe(true);expect(mode.active).toBe(false);
  });

  it('fits startup and an open main window inside the mirrored TV work area', async () => {
    const {normal, view} = await setup('darwin');
    display.workArea = {x: -1280, y: 24, width: 1280, height: 654};
    expect(mainWindowSize(display.workArea)).toEqual({width: 1280, height: 654, minWidth: 1100, minHeight: 654});
    screen.emit('display-added');
    expect(normal.getBounds()).toEqual({x: -1200, y: 24, width: 1200, height: 654});
    expect(normal.minimum).toEqual([1100, 654]);
    expect(view.setBounds).toHaveBeenLastCalledWith({x: 0, y: 0, width: 1200, height: 654});
    display.workArea = {x: 0, y: 24, width: 1920, height: 1016};
    screen.emit('display-removed');
    expect(normal.getBounds()).toEqual({x: 0, y: 24, width: 1200, height: 720});
    expect(normal.minimum).toEqual([1100, 720]);
    normal.close();
    expect(screen.listenerCount('display-removed')).toBe(0);
  });

  it('keeps one visible native Mac window and its view across modes and TV disconnection', async () => {
    const {mode, normal, host, view, contents} = await setup('darwin');
    normal.titleBarHeight = 28;
    await mode.set(true);
    expect(host()).toBe(normal);
    expect(normal.visible).toBe(true);
    expect(normal.contentView.children).toEqual([view]);
    expect(normal.resizable).toBe(false);
    expect(view.setBounds).toHaveBeenLastCalledWith({x: 0, y: 0, width: 1000, height: 115});
    mode.setOptions({pinned: false, orientation: 'vertical'});
    expect(normal.onTop).toBe(false);
    display.workArea = {x: -800, y: 25, width: 800, height: 535};
    screen.emit('display-metrics-changed');
    const compact = normal.getBounds();
    expect(compact.x + compact.width).toBe(0);
    expect(compact.y + compact.height).toBeLessThanOrEqual(560);
    await mode.set(false);
    expect(host()).toBe(normal);
    expect(normal.contentView.children).toEqual([view]);
    expect(normal.getBounds()).toEqual(display.workArea);
    expect(normal.resizable).toBe(true);
    expect(contents.close).not.toHaveBeenCalled();
    normal.close();
    expect(contents.close).toHaveBeenCalledTimes(1);
  });

  it('adapts when the user moves the window onto an already connected extended display', async () => {
    const {normal} = await setup('darwin');
    display.id = 2;
    display.workArea = {x: 1920, y: -80, width: 1024, height: 640};
    normal.setBounds({x: 2200, y: 20, width: 1200, height: 800});
    normal.emit('moved');
    expect(normal.minimum).toEqual([1024, 640]);
    expect(normal.getBounds()).toEqual(display.workArea);
    normal.setBounds({x: 1900, y: -80, width: 1024, height: 640});
    normal.emit('moved');
    expect(normal.getBounds().x).toBe(1900);
  });

  it('restores Mac fullscreen, maximization and pin state after queued mode changes', async () => {
    const {mode, normal} = await setup('darwin');
    const original = normal.getBounds();
    mode.setOptions({pinned: false, orientation: 'horizontal'});
    normal.maximize();
    normal.onTop = true;
    normal.fullScreen = true;
    const entered = mode.set(true);
    const duplicate = mode.set(true);
    const left = mode.set(false);
    await expect(Promise.all([entered, duplicate, left])).resolves.toEqual([true, true, false]);
    expect(normal.fullScreen).toBe(true);
    expect(normal.fullScreenable).toBe(true);
    expect(normal.maximized).toBe(true);
    expect(normal.onTop).toBe(true);
    expect(mode.active).toBe(false);
    normal.fullScreen = false;
    normal.unmaximize();
    expect(normal.getBounds()).toEqual(original);
  });
});
