import 'obsidian';

declare module 'obsidian' {
  interface MenuItem {
    /** Native submenu API, verified in Obsidian's runtime; omitted from its public typings. */
    setSubmenu(): Menu;
  }
}
