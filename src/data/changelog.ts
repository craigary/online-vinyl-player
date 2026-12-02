export interface ChangelogEntry {
  date: string
  items: ReadonlyArray<string>
}

export const CHANGELOG_ENTRIES: ReadonlyArray<ChangelogEntry> = [
  {
    date: '2026-12-03',
    items: [
      '右上角菜单新增安装入口，可将本站安装为独立应用。',
      '新增本地音频与歌词缓存，最高 300 MB，按最近播放自动清理。',
      '适配部分曲目的地区播放状态，受限曲目在专辑列表中置灰展示。',
      '优化专辑详情页与正在播放页之间的封面过渡与黑胶退场动画细节，消除切换闪烁。',
      '「关于」弹窗新增更新日志分页。',
    ],
  },
]
