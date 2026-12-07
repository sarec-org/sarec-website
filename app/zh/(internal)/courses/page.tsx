/**
 * 官网「课程」页 /zh/courses（指令 147 / 148）：讲座与课程。
 * 首屏大图 + 三块：即将开讲（报名）、商会系列课、往期讲座与课件（下载）。数据全部来自后台（/api/v1/courses），没有就不出那一块，不写死任何内容。
 * 样式照 11-04 好版本的设计语言：深蓝金、整屏大图、宋体大标题、直角细线。
 */
import type { Metadata } from 'next';
import { createPageMetadata } from '@/lib/seo';
import { CoursesView } from './CoursesView';
import c from './courses.module.css';
// 锚点条在 CoursesView 里：只列这一页真有的几块

export const metadata: Metadata = createPageMetadata({
  title: 'SAREC 讲座与课程｜中美房地产商会',
  description: 'SAREC 商会讲座与系列课：美国房地产的真实项目、市场判断与风险识别。即将开讲的讲座可在线报名，往期讲座的课件可在本页下载。',
  path: '/zh/courses'
});

export default function CoursesPage() {
  return (
    <>
      <section className={c.hero} aria-labelledby="courses-title">
        <div className={c.heroImg} aria-hidden="true" />
        <div className={c.heroShade} aria-hidden="true" />
        <div className={c.heroInner}>
          <p className={c.eb}>COURSES · 讲座与课程</p>
          <h1 id="courses-title" className={c.title}>SAREC 讲座与课程</h1>
          <p className={c.lead}>商会讲座围绕美国房地产的真实项目、市场判断与风险识别。</p>
          <p className={c.lead}>即将开讲的讲座可在线报名；往期讲座的课件整理后在本页下载。</p>
          <div className={c.ctaRow}>
            <a href="#courses-start" className={c.ctaPrimary}>看讲座安排 →</a>
            <a href="#past" className={c.ctaGhost}>往期课件下载</a>
          </div>
        </div>
      </section>
      <CoursesView />
    </>
  );
}
