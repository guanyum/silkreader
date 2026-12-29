import type { Language } from '../shared/languages.ts'
import type { Post } from '../web/src/App'

export type DemoPost = Post & {
  ageHours: number
  explanation: string
  scoreReason: string
  video?: { src: string; poster: string }
  replies?: DemoPost[]
}

const authors = {
  ridge: ['山野手记', 'Ridge Notes'],
  paper: ['纸上实验室', 'Paper Lab'],
  type: ['字形观察', 'Type Studies'],
  island: ['小岛开发志', 'Island Log'],
  prism: ['一格科学', 'Prism Field'],
  breeze: ['南风来信', 'South Wind'],
  glow: ['微光团队', 'Glow Studio'],
  space: ['留白研究所', 'Margin Club'],
} as const

type Pair = readonly [zh: string, en: string]
type Story = {
  id: number
  by: keyof typeof authors
  category: string
  score: number
  ageHours: number
  text: Pair
  explanation: Pair
  reason: Pair
  bilingual?: boolean
  saved?: 'regular' | 'later'
  read?: boolean
  image?: string
  video?: DemoPost['video']
  replies?: Story[]
}

// Keep IDs stable for links and use the same fictional authors as the project screenshots.
const stories: Story[] = [
  {
    id: 1, by: 'ridge', category: '设计', score: 9, ageHours: 0.3,
    text: ['天亮前的二十分钟，山脊还沉在蓝色里，湖面却先亮了。把清晨的颜色画成了一张海报。',
      'The lake caught the first light while the hills were still blue. I painted it with just three colors.'],
    explanation: ['画面里最亮的两处是太阳和它在水面上的倒影。试着遮住湖上的亮线，看看视线会停在哪里。',
      'The sun and its reflection are the two brightest spots. Cover the streaks on the lake and notice where your eye comes to rest.'],
    reason: ['附有原创海报，可以对照文字观察晨光的配色。', 'An original poster makes the palette easy to study.'],
    image: '/art/sunrise.svg',
  },
  {
    id: 2, by: 'paper', category: 'AI', score: 8, ageHours: 0.7, saved: 'regular', bilingual: true,
    text: ['读书时做了个小实验。请 AI 总结一本书之前，先写下三个问题。读完后，把它的回答和自己画线的段落放在一起对照。',
      'Before I ask AI to summarize a book, I write down three questions. Then I compare its answers with the passages I marked.'],
    explanation: ['比如先问「主人公为什么离开家？」读完一章，在原文里找一句支持答案的话。找不到证据的地方，正好值得重读。',
      'Try asking why the main character left home. After a chapter, look for one line that supports the answer. A gap in the evidence gives you a reason to reread.'],
    reason: ['给出了能在下一次阅读时直接试用的步骤。', 'A reading exercise with a built-in way to check the answer.'],
    replies: [
      {
        id: 21, by: 'breeze', category: 'AI', score: 7, ageHours: 0.5,
        text: ['我还加了一栏，记下书里没有回答的问题。', 'I added a column for questions the book leaves open.'],
        explanation: ['这一栏可以变成读书会的话题。', 'The open questions can seed a book club discussion.'],
        reason: ['提供了一个补充步骤。', 'Adds a practical follow-up step.'],
      },
      {
        id: 22, by: 'space', category: 'AI', score: 8, ageHours: 0.2,
        text: ['把页码也记下来，下一次讨论就能直接翻到那一页。', 'Save the page number too. Then you can flip straight to it at the next meeting.'],
        explanation: ['记录页码有助于把摘录放回原来的语境。', 'A page number lets the group read the surrounding passage.'],
        reason: ['解释了给引用加页码的用途。', 'Shows why page references are useful.'],
      },
    ],
  },
  {
    id: 3, by: 'type', category: '设计', score: 9, ageHours: 1.1,
    text: ['字体练习 04 · 同样的字号，为什么有些字看起来更大？试着把几个字母叠在同一组辅助线上。',
      'Same size, different heights. Try lining up a few letters on the same grid.'],
    explanation: ['字号定义的是字身的尺寸。看图中小写 a 的顶部和大写 A 的顶点，两者离基线的高度并不相同。',
      'Type size sets the size of the em square. Compare how far the lowercase a and the capital A rise above the baseline.'],
    reason: ['配图中的辅助线让字形差异一目了然。', 'The guides make the height difference visible at a glance.'],
    image: '/art/type.svg',
  },
  {
    id: 4, by: 'island', category: '独立开发', score: 8, ageHours: 1.5,
    text: ['给笔记工具加了离线搜索。坐地铁穿过隧道的时候，终于可以搜到上周记下的那句诗了。',
      'I added offline search to my notes app. Now I can find last week’s reading list on the subway.'],
    explanation: ['笔记和索引都保存在设备上，进入隧道后，搜索框仍能在本地查找关键词。',
      'The notes and their index live on the device, so a keyword search still works in a tunnel.'],
    reason: ['用通勤中的具体场景说明了功能价值。', 'A specific moment on a commute illustrates the benefit.'],
  },
  {
    id: 5, by: 'prism', category: '科技', score: 9, ageHours: 1.9, bilingual: true,
    text: ['一滴水也能当镜头。把它放在透明薄片上，对准一片树叶，就能看见叶脉交叉的细节。',
      'A drop of water makes a tiny lens. Hold it over a leaf to see where the veins meet.'],
    explanation: ['水滴的弧面让光线折射。慢慢调整水滴与叶片的距离，直到叶脉清晰。',
      'Light bends at the curved surface of the drop. Adjust its distance from the leaf until the veins come into focus.'],
    reason: ['用常见材料演示了折射现象。', 'An accessible demonstration of refraction using everyday materials.'],
  },
  {
    id: 6, by: 'island', category: '独立开发', score: 8, ageHours: 2.3, saved: 'later',
    text: ['花两分钟看看 Silk Reader 的阅读界面。这段操作演示配有英文解说。', 'Two minutes inside Silk Reader. Here’s a guided tour of the reading interface.'],
    explanation: ['预先录制的操作演示可以直接在本页观看。', 'This prerecorded walkthrough plays directly on the page.'],
    reason: ['完整展示了一次阅读操作。', 'Shows a reading workflow from start to finish.'],
    video: { src: '/tour.mp4', poster: '/tour.png' },
  },
  {
    id: 7, by: 'breeze', category: '其他', score: 7, ageHours: 2.7,
    text: ['周末交换书单，每个人只带一本书，再夹一张写给下一位读者的明信片。',
      'Bring one book to the swap. Tuck a postcard inside for the next reader.'],
    explanation: ['在明信片上写下自己最想重读的一页，让下一位读者知道从哪里开始。',
      'On the postcard, name a page you would reread. It gives the next reader a place to begin.'],
    reason: ['一个简单易行的读书会点子。', 'A simple idea for a book club.'],
  },
  {
    id: 8, by: 'space', category: 'AI', score: 7, ageHours: 3.1, bilingual: true,
    text: ['把每周的阅读笔记按问题归档，请模型找出相互矛盾的观点。下周的阅读清单就有了。',
      'I ask AI to spot disagreements in my notes. That gives me a reading list for next week.'],
    explanation: ['先核对两篇文章是否讨论同一个问题，再比较各自的证据。研究对象不同，也可能让观点看起来相反。',
      'Check that both articles ask the same question before comparing their evidence. Different audiences can make two conclusions seem at odds.'],
    reason: ['提出了整理阅读笔记的具体方法。', 'Suggests a method for sorting reading notes.'],
  },
  {
    id: 9, by: 'glow', category: '创业', score: 8, ageHours: 9, read: true, saved: 'regular',
    text: ['这周的用户访谈只问一个问题。上一次遇到这个麻烦时，你是怎么解决的？',
      'We asked everyone one question. How did you solve this problem last time?'],
    explanation: ['请对方回忆上一次经历，再追问当时打开了哪个工具、在哪一步停了下来。',
      'Ask about the last incident, then follow up on which tool they opened and where they got stuck.'],
    reason: ['问题聚焦真实发生过的行为。', 'The question invites a concrete example of past behavior.'],
  },
  {
    id: 10, by: 'ridge', category: '设计', score: 6, ageHours: 28, read: true,
    text: ['第一张山湖海报的小稿只用了铅笔。先把画面分成明、中、暗三块，再挑颜色。',
      'The first sketch of the lake poster was in pencil. I blocked in light, medium and dark shapes before picking colors.'],
    explanation: ['先看明暗关系，就能判断轮廓是否容易辨认。', 'Planning the values first helps you see if the silhouette is clear.'],
    reason: ['分享了绘画过程，未附小稿。', 'Describes the process but omits the sketch.'],
  },
  {
    id: 11, by: 'glow', category: '创业', score: 7, ageHours: 63, bilingual: true,
    text: ['今天删掉了注册后的第三封邮件。用户说，第一封里那张清单就够了。',
      'Today we dropped the third welcome email. Readers said the checklist in the first one was enough.'],
    explanation: ['团队据此缩短了欢迎流程，后续可以观察完成清单的人数是否变化。',
      'The team shortened onboarding. They can now check whether the number of people completing the checklist changes.'],
    reason: ['记录了由用户反馈引发的一次改动。', 'Connects feedback to a specific change.'],
  },
  {
    id: 12, by: 'paper', category: 'AI', score: 5, ageHours: 132, read: true,
    text: ['下周试试让 AI 给读书笔记出题。', 'Next week I’ll ask AI to turn my notes into a quiz.'],
    explanation: ['可以先选一章笔记，让模型出三道能从原文中核实答案的问题。',
      'Start with notes from one chapter and ask for three questions whose answers you can verify in the text.'],
    reason: ['提出了计划，尚未分享结果。', 'A plan with no results yet.'],
  },
]

export function demoPosts(language: Language): DemoPost[] {
  const target = language === 'zh' ? 'zh' : 'en'
  const local = ([zh, en]: Pair) => target === 'zh' ? zh : en
  const now = Date.now()
  const clock = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const date = new Intl.DateTimeFormat(language, { month: 'numeric', day: 'numeric' })
  const full = new Intl.DateTimeFormat(language, { dateStyle: 'long', timeStyle: 'short' })

  function post(story: Story): DemoPost {
    const { id, by, ageHours, category, score, bilingual, image, saved, text } = story
    const author = local(authors[by])
    const posted = now - ageHours * 3_600_000
    const sourceLanguage = bilingual ? (target === 'zh' ? 'en' : 'zh') : target
    return {
      id: String(id), xPostId: String(9999 + id), ageHours, category, qualityScore: score,
      author, handle: '@demo_' + by, initials: author.slice(0, 2).toUpperCase(),
      avatarUrl: '/art/avatar-' + by + '.svg', source: local(['我的关注', 'Following']),
      text: text[sourceLanguage === 'zh' ? 0 : 1], sourceLanguage, contentTruncated: false,
      translation: bilingual ? local(text) : undefined,
      translationTarget: bilingual ? target : undefined,
      translationStatus: bilingual ? 'done' : 'skipped',
      scoreReason: local(story.reason), explanation: local(story.explanation),
      media: image ? [{ type: 'image', url: image }] : [], video: story.video, links: [],
      time: ageHours < 24 ? clock.format(posted) : date.format(posted), fullTime: full.format(posted),
      favorite: !!saved, favoriteKind: saved, unread: !story.read,
      isRecommended: null, recommendationJobId: null, replies: story.replies?.map(post),
    }
  }
  return stories.map(post)
}
