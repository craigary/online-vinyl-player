export interface ChangelogEntry {
  date: string
  items: ReadonlyArray<string>
}

export const CHANGELOG_ENTRIES: ReadonlyArray<ChangelogEntry> = [
  {
    date: '2026-12-05',
    items: [
      '新增版本更新提醒，以及拷贝链接、点击受限曲目时的轻提示。',
      '新增 404 页面。',
      '优化首页唱片架的滑动手感与横屏播放界面细节。',
      '修复部分设备上的播放与离线缓存兼容性问题。',
      '优化 PWA 应用的使用体验。',
    ],
  },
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
