export type PublicationCopyKind = 'template' | 'tags' | 'keywords' | 'title';

type CopyEntry = Record<PublicationCopyKind, string> & { name: string; category: string };

export const publicationCopyLibrary: CopyEntry[] = [
  {
    name: '综合短剧',
    category: '通用',
    template:
      '把时间留给好故事。\n在人物的选择里看见命运的转折，在平凡的日常里遇见真切的情绪。愿这一段剧情，给你片刻投入，也留下一点回味。\n喜欢这个故事，欢迎订阅。也欢迎在评论区聊聊，哪一个瞬间打动了你。',
    tags: '#短剧 #剧情 #故事 #人物故事 #情感 #ChineseDrama #ShortDrama #Drama',
    keywords:
      '短剧, 剧情, 人物故事, 中文短剧, 情感故事, 故事情节, Chinese drama, short drama, storytelling, drama',
    title: '当命运推开另一扇门，她决定把人生的选择权留给自己',
  },
  {
    name: '剧情分享',
    category: '通用',
    template:
      '故事的动人之处，常常藏在一个眼神、一次停顿和一个终于说出口的决定里。\n这里陪你走近人物，读懂情绪，也看见每一次选择背后的重量。\n感谢观看。欢迎订阅，把值得回味的剧情留在我们的下一次相遇。',
    tags: '#剧情分享 #人物关系 #故事推荐 #影视故事 #情节 #Drama #Storytelling #ChineseDrama',
    keywords:
      '剧情分享, 人物关系, 影视故事, 故事推荐, 情节转折, 人物情感, 剧情讨论, drama story, character story, Chinese drama',
    title: '一句迟来的真心，让那些沉默多年的往事终于有了回声',
  },
  {
    name: '繁體短劇',
    category: '通用',
    template:
      '把片刻留給故事，把心情交給光影。\n有人在重逢裡讀懂遺憾，有人在低谷中重新出發。我們陪你看見人物的選擇，也珍惜每一份真實的感動。\n喜歡這段劇情，歡迎訂閱。也期待在留言區，聽見你的看法。',
    tags: '#短劇 #劇情 #情感故事 #人物故事 #華語短劇 #ChineseDrama #ShortDrama #Drama',
    keywords:
      '短劇, 劇情, 情感故事, 人物故事, 華語短劇, 劇情分享, 故事推薦, Chinese drama, short drama, Mandarin drama',
    title: '走過誤解與離別，她終於在重逢的那一天聽見了真心',
  },
  {
    name: 'English drama',
    category: '通用',
    template:
      'Every choice carries a story.\nFollow the quiet moments, difficult decisions, and unexpected turns that bring these characters to life. We hope this story gives you something to feel and something to remember.\nEnjoyed watching? Subscribe for more stories, and tell us which moment stayed with you.',
    tags: '#ChineseDrama #ShortDrama #Drama #Storytelling #CharacterJourney #EmotionalStory #DramaStories',
    keywords:
      'Chinese drama, short drama, drama story, character journey, emotional story, storytelling, Mandarin drama, relationships, life choices',
    title: 'She Chose a New Beginning When Life Refused to Give Her an Easy Answer',
  },
  {
    name: '都市情感',
    category: '情感',
    template:
      '在人来人往的城市里，总有一些相遇，让平凡的日子有了不同的意义。\n我们关注爱情里的靠近与退让，也珍惜关系中坦诚、尊重和重新理解彼此的勇气。\n欢迎订阅，与我们一起走进故事。你会怎样面对人物此刻的选择？欢迎留下你的想法。',
    tags: '#都市情感 #情感故事 #爱情 #人物关系 #都市短剧 #ChineseDrama #RomanceDrama #Drama',
    keywords:
      '都市情感, 爱情故事, 人物关系, 都市短剧, 情感选择, 关系成长, 相遇与离别, romance drama, urban drama, Chinese romance',
    title: '在人海中再次相遇，这一次他们终于学会坦诚相待',
  },
  {
    name: '甜宠日常',
    category: '情感',
    template:
      '心动未必轰轰烈烈，也可以是被认真记住的小事，是恰到好处的关心，是有人愿意向你走近。\n把柔软的时刻留在故事里，让忙碌的一天多一点轻盈和甜意。\n喜欢这样的相处，欢迎订阅。也来评论区分享，你最喜欢哪一个心动细节。',
    tags: '#甜宠 #心动瞬间 #爱情故事 #浪漫日常 #恋爱剧情 #Romance #RomanceDrama #ChineseDrama',
    keywords:
      '甜宠, 心动瞬间, 浪漫日常, 恋爱故事, 温柔相处, 甜蜜互动, 爱情剧情, sweet romance, romantic drama, love story',
    title: '那些不经意的小小偏爱，原来早已藏着他的认真',
  },
  {
    name: '重逢和解',
    category: '情感',
    template:
      '有些话兜兜转转，终于等到可以好好说出口的那一天。\n我们把故事留给重逢，也留给释怀。看人物如何面对遗憾，如何在理解与告别之间，为自己找到新的答案。\n欢迎订阅。愿每一次看完故事，都能让心里多一点从容。',
    tags: '#重逢 #和解 #情感故事 #遗憾与释怀 #人物成长 #RomanceDrama #EmotionalStory #Drama',
    keywords:
      '重逢, 和解, 情感故事, 释怀, 遗憾, 人物成长, 关系修复, 再次相遇, reunion story, emotional drama, reconciliation',
    title: '多年后重逢，他们终于把错过的答案说给彼此听',
  },
  {
    name: '家庭亲情',
    category: '情感',
    template:
      '家人的牵挂，有时藏在寻常饭菜里，有时藏在一句迟到的理解中。\n这里记录亲情中的温暖、磨合与成长，也关注每个人如何在关系里被看见、被尊重。\n感谢你停下来听完这个故事。欢迎订阅，也欢迎分享那段让你想起家人的情节。',
    tags: '#家庭故事 #亲情 #家庭关系 #温情故事 #人间烟火 #FamilyDrama #FamilyStory #ChineseDrama',
    keywords:
      '家庭故事, 亲情, 家庭关系, 温情剧情, 代际沟通, 家人理解, 生活故事, family drama, family story, emotional storytelling',
    title: '一顿迟来的团圆饭，让一家人终于听懂彼此的牵挂',
  },
  {
    name: '逆境成长',
    category: '成长',
    template:
      '低谷会让脚步变慢，却也可能成为重新认识自己的起点。\n看人物如何面对失意，重新选择方向，把一次次不被看好的尝试，走成属于自己的路。\n如果故事里的坚持也触动了你，欢迎订阅。下一段成长，我们一起见证。',
    tags: '#逆境成长 #重新出发 #人生选择 #励志故事 #成长 #CharacterJourney #LifeStory #ChineseDrama',
    keywords:
      '逆境成长, 重新出发, 人生选择, 励志故事, 低谷与成长, 人物转变, 坚持自我, character growth, new beginning, life story',
    title: '被生活推入低谷之后，他开始一步步找回自己的方向',
  },
  {
    name: '女性成长',
    category: '成长',
    template:
      '不必用别人的期待，定义自己的人生。\n我们关注女性在关系、家庭与事业中的思考与选择。看她如何建立边界、找回热爱，也看见独立与温柔可以同时存在。\n欢迎订阅。愿故事里的每一次向前，都能让你感受到属于自己的力量。',
    tags: '#女性成长 #独立女性 #自我选择 #人生故事 #女性力量 #WomenStories #CharacterGrowth #ChineseDrama',
    keywords:
      '女性成长, 独立女性, 自我选择, 女性故事, 人生边界, 事业与生活, 人物成长, women stories, personal growth, female lead drama',
    title: '当她不再等待别人认可，人生才真正开始向自己靠近',
  },
  {
    name: '职场故事',
    category: '成长',
    template:
      '职场里的每一步，既有能力的较量，也有人与人之间的理解和选择。\n在故事中看见努力的分量，读懂合作的边界，也为每一次踏实的成长留一个位置。\n欢迎订阅。关于人物的这次决定，你有怎样的看法？期待在评论区与你交流。',
    tags: '#职场故事 #职场成长 #人物选择 #事业 #成长故事 #WorkplaceDrama #CareerStory #ChineseDrama',
    keywords:
      '职场故事, 职场成长, 事业选择, 工作与生活, 职场关系, 团队合作, 人物成长, workplace drama, career story, professional growth',
    title: '一次看似平常的选择，让她重新看清努力的方向',
  },
  {
    name: '悬疑反转',
    category: '成长',
    template:
      '答案也许就藏在一个被忽略的细节里。\n跟随人物的视角梳理线索，在看似熟悉的关系中发现另一种可能。我们陪你关注情节，也认真对待每一次推理。\n欢迎订阅。你最先注意到的是哪一条线索？来评论区说说你的判断。',
    tags: '#悬疑 #剧情反转 #线索 #人物关系 #悬疑故事 #MysteryDrama #PlotTwist #Drama',
    keywords:
      '悬疑, 剧情反转, 故事线索, 人物关系, 真相追寻, 悬疑剧情, 推理讨论, mystery drama, plot twist, suspense story',
    title: '所有人都忽略的那句话，藏着整段往事的另一种解释',
  },
  {
    name: '古装情感',
    category: '古风',
    template:
      '一纸旧约，一场相逢，写尽人物心中的牵挂与抉择。\n在古风故事里看见真情，也看见承诺与责任如何改变一个人的路。愿这些起伏，带你走近角色心底的答案。\n喜欢这段故事，欢迎订阅。与我们一起，在光影中慢慢读懂人心。',
    tags: '#古装剧情 #古风 #古装情感 #人物故事 #情感选择 #CostumeDrama #HistoricalDrama #ChineseDrama',
    keywords:
      '古装剧情, 古风故事, 古装情感, 人物抉择, 古代爱情, 情感故事, 故事情节, costume drama, historical romance, Chinese period drama',
    title: '风雪归途重逢故人，她终于读懂那句未曾说完的承诺',
  },
  {
    name: '江湖侠义',
    category: '古风',
    template:
      '江湖不只有刀光剑影，也有守诺的分量与同行的情义。\n跟随人物走过风雨，看他们在进退之间坚守什么，又为谁迈出下一步。\n欢迎订阅。愿每一段江湖故事，都能留下值得回味的情与义。',
    tags: '#江湖 #侠义 #武侠故事 #人物情义 #古风剧情 #Wuxia #WuxiaDrama #ChineseDrama',
    keywords:
      '江湖故事, 侠义, 武侠剧情, 江湖情义, 人物承诺, 古风故事, 同行与守护, wuxia, martial arts drama, Chinese wuxia story',
    title: '走过一场江湖风雨，他终于明白值得守护的是什么',
  },
  {
    name: '古风权谋',
    category: '古风',
    template:
      '局势的变化，往往始于一次不动声色的选择。\n我们陪你梳理人物立场，关注谋略背后的代价，也读懂权力与真心之间的拉扯。\n欢迎订阅。故事走到这里，你更理解谁的决定？期待听见你的看法。',
    tags: '#古风权谋 #古装剧情 #人物博弈 #局势 #谋略 #HistoricalDrama #PoliticalDrama #ChineseDrama',
    keywords:
      '古风权谋, 古装剧情, 人物博弈, 局势变化, 谋略, 权力与选择, 人物立场, historical drama, palace intrigue, political drama',
    title: '一场无声的交锋之后，她终于为自己争回了选择的余地',
  },
  {
    name: '穿越人生',
    category: '古风',
    template:
      '当熟悉的经验遇见陌生的世界，新的故事由此展开。\n看人物如何适应变化，理解眼前的人，也在一次次尝试中重新思考自己想要怎样的人生。\n欢迎订阅，与我们一起走进这段跨越时空的旅程。',
    tags: '#穿越 #穿越故事 #古风剧情 #时空 #人生选择 #TimeTravel #TimeTravelDrama #ChineseDrama',
    keywords:
      '穿越, 穿越故事, 时空旅程, 古风剧情, 陌生世界, 适应与成长, 人生选择, time travel, time travel drama, Chinese fantasy drama',
    title: '来到陌生的时代，她用自己的方式重新书写日常',
  },
  {
    name: '玄幻修行',
    category: '幻想',
    template:
      '修行的路，既是走向更远的天地，也是学会认识自己的过程。\n跟随角色经历考验，看他们如何面对诱惑与挫折，在力量之外找到真正愿意坚守的东西。\n喜欢这样的旅程，欢迎订阅。下一段故事，我们继续同行。',
    tags: '#玄幻 #修行故事 #幻想世界 #人物成长 #冒险 #Xianxia #FantasyDrama #ChineseFantasy',
    keywords:
      '玄幻, 修行故事, 幻想世界, 人物成长, 修炼历程, 考验与选择, 冒险故事, xianxia, cultivation story, Chinese fantasy',
    title: '经历一场场考验之后，他终于找到属于自己的修行之路',
  },
  {
    name: '奇幻冒险',
    category: '幻想',
    template:
      '未知的世界里，总有值得出发的理由。\n在奇遇中发现新的可能，在同行中读懂信任与勇气。愿这一段冒险，带你暂时离开日常，也遇见更宽阔的想象。\n欢迎订阅，与我们一起走向故事的下一站。',
    tags: '#奇幻 #冒险故事 #幻想世界 #勇气 #同行 #Fantasy #AdventureStory #FantasyDrama',
    keywords:
      '奇幻故事, 冒险旅程, 幻想世界, 未知探索, 勇气与信任, 同行伙伴, 人物旅程, fantasy adventure, adventure story, fantasy world',
    title: '一次意外的相遇，让他们踏上从未想过的冒险旅程',
  },
  {
    name: '重生故事',
    category: '幻想',
    template:
      '如果有机会重新开始，你会把怎样的选择留给自己？\n故事中的重来，不只是改变过去，也是看清遗憾、珍惜眼前。我们陪你关注每一次决定，见证人物如何走向新的答案。\n欢迎订阅，也来聊聊你最在意的那次选择。',
    tags: '#重生 #重新选择 #人生故事 #命运转折 #成长 #RebirthStory #SecondChance #ChineseDrama',
    keywords:
      '重生故事, 重新选择, 人生重来, 命运转折, 珍惜眼前, 人物成长, 第二次机会, rebirth story, second chance, character journey',
    title: '当人生有了重新选择的机会，她决定先找回真正的自己',
  },
  {
    name: '漫画动画',
    category: '幻想',
    template:
      '用画面打开想象，让角色的成长带我们看见更大的世界。\n这里珍惜故事里的热爱、伙伴与坚持，也愿意慢慢读懂每个人物的犹豫和勇敢。\n喜欢这段旅程，欢迎订阅。期待与你在评论区分享角色留下的那些精彩瞬间。',
    tags: '#漫画故事 #动画剧情 #角色成长 #幻想 #冒险 #Donghua #AnimationStory #Fantasy',
    keywords:
      '漫画故事, 动画剧情, 角色成长, 幻想冒险, 人物羁绊, 动画故事, 热爱与坚持, donghua, animation story, character development',
    title: '从独自前行到并肩作战，他在冒险中找到了自己的答案',
  },
  {
    name: '小说推文',
    category: '故事',
    template:
      '让文字里的世界，在这一刻有了画面。\n跟随人物走近故事，在情节的起落间感受选择的重量，也留意那些值得细读的心绪与伏笔。\n欢迎订阅。愿每一段故事，都能成为你忙碌生活中的一小段沉浸时光。',
    tags: '#小说故事 #小说推文 #故事分享 #人物命运 #情节 #NovelStory #Storytelling #Fiction',
    keywords:
      '小说故事, 小说推文, 故事分享, 人物命运, 情节发展, 伏笔, 阅读故事, novel story, fiction storytelling, narrative',
    title: '在所有人都以为故事结束时，她为自己写下了新的开篇',
  },
  {
    name: '治愈故事',
    category: '故事',
    template:
      '有些故事不急着给出答案，只是温柔地陪你坐一会儿。\n在细小的善意里感受人与人的连接，在缓慢的改变中看见生活依然值得期待。\n感谢你来到这里。欢迎订阅，把下一段安静而温暖的时光留给自己。',
    tags: '#治愈故事 #温暖日常 #生活故事 #善意 #情感 #Heartwarming #LifeStory #Storytelling',
    keywords:
      '治愈故事, 温暖日常, 生活故事, 细小善意, 人与人, 日常情感, 温柔时刻, heartwarming story, everyday life, gentle storytelling',
    title: '那个寻常午后的一点善意，悄悄改变了她往后的生活',
  },
  {
    name: '人生百态',
    category: '故事',
    template:
      '每个人的生活，都有旁人未曾读懂的章节。\n我们用故事走近不同的人生，关注关系中的温度，也理解选择背后的不容易。\n欢迎订阅。看过之后，愿你对人物多一份理解，也对自己的生活多一点从容。',
    tags: '#人生百态 #生活故事 #人间故事 #人物 #人生选择 #LifeStories #HumanStories #Drama',
    keywords:
      '人生百态, 生活故事, 人间故事, 人物选择, 日常生活, 关系与理解, 生活感悟, life stories, human stories, everyday drama',
    title: '走过那些不被理解的日子，他开始学会与自己和解',
  },
  {
    name: '轻喜剧场',
    category: '故事',
    template:
      '给忙碌的日常，留一点轻松的笑意。\n故事里有小小的误会，也有可爱的认真；有意料之外的插曲，也有慢慢靠近的温暖。\n如果这段剧情让你会心一笑，欢迎订阅。下次见面，我们继续在故事里放松片刻。',
    tags: '#轻喜剧 #喜剧故事 #生活趣事 #轻松日常 #剧情 #ComedyDrama #FeelGood #ChineseDrama',
    keywords:
      '轻喜剧, 喜剧故事, 生活趣事, 轻松日常, 可爱互动, 日常误会, 温暖剧情, comedy drama, feel good story, everyday comedy',
    title: '原本只是一个小小误会，却让他们的日常变得格外有趣',
  },
];
