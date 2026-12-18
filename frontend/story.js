/* ============================================================
 * 物語の場面と妖怪屋（依頼の受注・報告）
 *  - 場面: 背景＋立ち絵＋和紙のテキスト枠で進むノベル風の画面
 *  - 妖怪屋: 店主・朱野 番から依頼を受け、達成したら報告して報酬を受け取る
 * app.js の currentRole / currentFaction / DEVICE_ID / apiGet / apiPost / showToast を使う。
 * ============================================================ */

const STORY_SEEN_KEY = 'yokai_story_seen';   // 再生済みの場面 ID（JSON 配列）

const STORY_ASSETS = {
  bg: {
    exterior: 'assets/story/bg_yokaiya_exterior.webp',
    interior: 'assets/story/bg_yokaiya_interior.webp',
    night:    'assets/story/bg_yokaiya_night.webp',
    snow:     'assets/story/bg_yukionna_snow.webp',
    kagami:   'assets/story/bg_kagamigaike.webp',
    irori:    'assets/story/bg_yuki_irori.webp',
  },
  sprite: {
    ban:         'assets/story/ban_stand.webp',
    shino:       'assets/story/shino_stand.webp',
    tamaki:      'assets/story/tamaki_stand.webp',
    tomoshimaru: 'assets/story/tomoshimaru_stand.webp',
    // 催し「鏡ヶ池の雪女」の限定妖怪（図鑑の絵と同じ）
    hime:        'assets/story/hime_stand.webp',
    yukitaro:    'assets/story/yukitaro_stand.webp',
    tsurara:     'assets/story/tsurara_stand.webp',
    yukimushi:   'assets/story/yukimushi_stand.webp',
  },
};

/** 小さく描く立ち絵（付喪神など）。テキスト枠の上に乗るように出す */
const STORY_SMALL_SPRITES = new Set(['tomoshimaru', 'yukitaro', 'yukimushi']);

/** ロールごとの位（C→S）。見習いから始まり、ランクが上がるごとに一人前になっていく */
const ROLE_RANK_NAMES = {
  onmyoji:    { C: '陰陽生',     B: '陰陽師', A: '陰陽博士',     S: '陰陽頭' },
  kitoshi:    { C: '祈祷見習い', B: '祈祷師', A: '加持の祈祷師', S: '大祈祷師' },
  miko:       { C: '巫',         B: '神子',   A: '斎',           S: '大斎' },
  yojutsushi: { C: '契り見習い', B: '妖術師', A: '百鬼の取次',   S: '百鬼の主' },
  yamabushi:  { C: '新客',       B: '度衆',   A: '先達',         S: '大先達' },
  jujutsushi: { C: '写し手',     B: '呪術師', A: '紋の匠',       S: '書き換えの大家' },
};

function _storyCtx() {
  const role = (typeof currentRole !== 'undefined' && currentRole) || 'onmyoji';
  const faction = (typeof currentFaction !== 'undefined' && currentFaction) || 'exorcist';
  const rank = _shop.data?.rank || 'C';
  const info = (typeof ROLE_INFO !== 'undefined' && ROLE_INFO[role]) || { kanji: '視える者' };
  const sup = faction === 'supernatural';
  return {
    faction, role, rank,
    vars: {
      role: info.kanji,
      rankName: ROLE_RANK_NAMES[role]?.[rank] ?? ROLE_RANK_NAMES[role]?.C ?? '見習い',
      side: sup ? '招き手' : '祓い手',
      act: sup ? '契約' : '封印',
    },
  };
}

/* ------------------------------------------------------------
 * 台本
 *  text  : 文字列、または { exorcist, supernatural } で陣営ごとに出し分け。{role} などを差し込める
 *  who   : 話し手の立ち絵（STORY_ASSETS.sprite のキー）。null なら立ち絵なし
 *  side  : その場にいる、もう一人の立ち絵（暗く出す）。二人のときは店主が左、相手が右に立つ
 *  name  : 名札（省略時は地の文）
 *  bg    : 背景を切り替える
 *  dim   : true なら立ち絵を暗くする（店主以外が話す・地の文のとき、店主を後ろに残す）
 *  fx    : 'appear'（墨が滲むように登場）/ 'shadow'（赤い大きな影）/ 'bell'（鈴の音の揺れ）
 *  choices: [{ text, reply: [行…] }] 選んだ答えに応じて差し込む行
 * ------------------------------------------------------------ */
const BAN = '朱野 番';
const SCENES = {
  prologue_meet: {
    title: '序 視える者',
    lines: [
      { bg: 'exterior', text: '夕暮れの帰り道。スマホの画面の端を、翡翠色の灯がよぎった。' },
      { text: '振り向いても、何もいない。けれど画面越しには、確かに視える。灯はふわりと揺れて、細い路地の奥へ消えていく。' },
      { text: '路地の突き当たりに、古びた店があった。暖簾には「妖怪屋」。' },
      { text: '――ちりん。どこかで、鈴が鳴った。', fx: 'bell' },
      { bg: 'interior', who: 'ban', name: '？？？', fx: 'appear', text: 'いらっしゃい。……おや。その灯が視えて、ここまで来たのかい。' },
      { who: 'ban', name: '？？？', text: '珍しいねえ。今どき、視える人なんて、そうはいないよ。' },
      { who: 'ban', name: '？？？', text: '聞きたいことがありそうな顔だ。', choices: [
        { text: 'ここは、何の店？', reply: [
          { who: 'ban', name: '？？？', text: '古道具屋さ。お面に鏡に、古いお札。持ち主に忘れられた物ばかりだよ。' },
          { who: 'ban', name: '？？？', text: 'それと、もうひとつ。――妖にまつわる「依頼」を、取り次いでる。' },
        ]},
        { text: 'あの翡翠色の灯は？', reply: [
          { who: 'ban', name: '？？？', text: '人魂さ。縫い目からこぼれた、小さな妖の灯だよ。' },
          { who: 'ban', name: '？？？', text: '悪さをするほどの力はない。けれど、放っておけば迷い続ける。' },
        ]},
      ]},
      { who: 'ban', name: '？？？', text: 'この国には、人の世と、人ならぬものの世がある。そのあいだには「縫い目」があってね。' },
      { who: 'ban', name: '？？？', text: '近ごろ、その縫い目があちこちで綻んでる。行き場をなくした荒魂が、町に漏れ出しているのさ。' },
      { who: 'ban', name: '？？？', text: {
        exorcist:     'あんたの目……ああ、「閉じ直す」側の目だ。荒魂を鎮めて、本来の世へ還す。祓い手の目をしてる。',
        supernatural: 'あんたの目……ああ、「開け放つ」側の目だ。居場所をなくした妖を招いて、結ぶ。招き手の目をしてる。',
      }},
      { who: 'ban', name: '？？？', text: '見たところ、{role}の素質があるね。とはいえ今はまだ「{rankName}」。見習いってところだ。' },
      { who: 'ban', name: '？？？', text: 'なに、最初はみんな見習いさ。依頼をこなして腕を上げれば、そのうち一人前の{role}になれる。' },
      { who: 'ban', name: BAN, text: '申し遅れたね。わたしは朱野 番（あけの ばん）。この店の、まあ、店番みたいなもんさ。' },
      { who: 'ban', name: BAN, text: 'わたしは、どっちの味方でもない。祓い手の依頼も、招き手の依頼も、等しく取り次ぐ。それがこの店の決まりでね。' },
      { who: 'ban', name: BAN, text: 'ただし、腕に見合わない仕事は回せない。難しい依頼は、ランクが上がってからだよ。' },
      { who: 'ban', fx: 'shadow', text: 'ふいに、提灯の灯がゆらいだ。壁に映った店主の影が、ありえないほど大きく――赤く――' },
      { who: 'ban', name: BAN, text: '……ん？　どうかしたかい。' },
      { who: 'ban', text: '瞬きをすると、影はもう、ただの影だった。' },
      { who: 'ban', name: BAN, text: 'さて。手始めに、ひとつ頼まれてくれないかい。依頼帳を見せよう。' },
    ],
  },

  tutorial_accept: {
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, text: '店の外に、さっきの翡翠色の灯が漂ってるだろう。あれは近くに湧いた小さな妖さ。' },
      { who: 'ban', name: BAN, text: '地図で灯を見つけたら、そばまで歩いていってごらん。二十メートルまで近づけば、手が届く。' },
      { who: 'ban', name: BAN, text: {
        exorcist:     '札で封じて、図鑑に収めておいで。それが祓い手の作法だ。',
        supernatural: '契りを結んで、図鑑に迎えておいで。術力を少し使うから、覚えておくんだよ。',
      }},
      { who: 'ban', name: BAN, text: 'いちばん近い灯までの道しるべを、地図の上に出しておくよ。迷ったら、それを辿りな。' },
      { who: 'ban', name: BAN, text: '済んだら、またこの店に顔を出しな。報告を聞いてから、報酬を渡すよ。' },
      { who: 'ban', name: BAN, text: '暖簾はいつでも出してある。地図の右にある「妖怪屋」から来ておくれ。' },
    ],
  },

  tutorial_report: {
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, fx: 'appear', text: 'おかえり。……ふふ、ちゃんと{act}できたみたいだね。' },
      { who: 'ban', name: BAN, text: 'どうだい、思ったより怖くなかったろう。あの子らは小さい。本当に骨が折れるのは、名のある妖さ。' },
      { who: 'ban', name: BAN, text: 'これは約束の報酬。それと――今日からあんたは「妖怪屋の客」だ。' },
      { who: 'ban', name: BAN, text: '依頼帳に、次の仕事を出しておいたよ。腕が上がれば、もっと面白い依頼も回してあげよう。' },
      { who: 'ban', name: BAN, fx: 'shadow', text: '……楽しみにしてるよ。あんたが、どんな顔を見せてくれるのか。' },
    ],
  },

  /* ---- ロールの章 第一章（構成は docs/story.md） ---- */

  // 陰陽師「式の紙」
  onmyoji_1_accept: {
    title: '陰陽の章 一　式の紙',
    lines: [
      { bg: 'interior', text: '店に入ると、棚の上で何かが、かさりと動いた。' },
      { text: '人の形に切られた、古い和紙。風もないのに、こちらへ向き直る。' },
      { who: 'ban', name: BAN, fx: 'appear', text: 'おや、そいつがあんたに懐くとはね。それは「式」――陰陽師が使う、紙の使いさ。' },
      { who: 'ban', name: BAN, text: '百年ほど前、ここに通ってた客の忘れ物でね。暦と星で、縫い目の綻びを読もうとした男だった。' },
      { who: 'ban', name: BAN, text: '名は宵星（よいぼし）。置いていったのは式と、この帳面だけ。表紙に『星読みの帳』とある。', choices: [
        { text: '中を見せてほしい', reply: [
          { who: 'ban', name: BAN, text: '読めるもんならね。わたしには、ただの数字と線にしか見えないよ。' },
          { who: 'ban', dim: true, text: '頁をめくると、日付と方角、そして見慣れた町の名が、細かな字でびっしりと並んでいた。' },
        ]},
        { text: 'その客は、どうなったの？', reply: [
          { who: 'ban', name: BAN, text: 'さあねえ。最後に来たのは、雪の晩だった。' },
          { who: 'ban', name: BAN, text: '「答えが出た」とだけ言って、それきりさ。' },
        ]},
      ]},
      { who: 'ban', name: BAN, text: '式は、妖の動きを覚える。あんたが封じるところを見せてやれば、そのうち帳面の読み方も教えてくれるだろうさ。' },
      { who: 'ban', name: BAN, text: '理屈がわかれば、扱える。……陰陽師ってのは、そういう生き物だろう？' },
      { who: 'ban', dim: true, text: '紙の人形が、あなたの肩に、ちょこんと乗った。' },
    ],
  },
  onmyoji_1_report: {
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, fx: 'appear', text: 'おかえり。式が、ずいぶん落ち着いた顔をしてるね。……紙に顔はないけども。' },
      { who: 'ban', dim: true, text: '帳面の白紙の頁に、墨がひとりでに滲み出した。あなたが灯を鎮めた場所が、点となって記されていく。' },
      { who: 'ban', name: BAN, text: '……へえ。百年ぶりに、帳面が書き足されたよ。' },
      { who: 'ban', name: BAN, text: '点を結べば線になる。線が重なるところに、綻びがある。宵星は、そうやってこの国の縫い目を読もうとしていたのさ。' },
      { who: 'ban', name: BAN, text: '帳面は、あんたが持っていきな。続きを書けるのは、もうあんたしかいない。' },
      { who: 'ban', name: BAN, fx: 'shadow', text: 'ただ、ひとつだけ。最後の頁は、まだ開けないほうがいい。……あれは、読めないものを読もうとした頁だから。' },
    ],
  },

  // 祈祷師「家鳴りの家」
  kitoshi_1_accept: {
    title: '祈祷の章 一　家鳴りの家',
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, fx: 'appear', text: 'ああ、来たね。ちょうどよかった。今朝、こんな手紙が届いたんだ。' },
      { who: 'ban', dim: true, text: '震える字の便箋。『夜になると、家がみしみしと鳴ります。主人が亡くなってから、ずっとです』' },
      { who: 'ban', name: BAN, text: '町はずれに住んでる、タエさんって人さ。うちの古いお客でね。' },
      { who: 'ban', name: BAN, text: '家鳴りは、悪い妖じゃない。家が寂しがると、ああやって鳴くのさ。けど、その声に寄ってくる小物がいる。', choices: [
        { text: '家鳴りを封じればいい？', reply: [
          { who: 'ban', name: BAN, text: 'いいや。家鳴りは、あの家の一部だよ。封じたら、家ごと黙りこむ。' },
          { who: 'ban', name: BAN, text: '……祈祷師なら、わかるだろう？　お引き取り願うのは、招かれざる客だけさ。' },
        ]},
        { text: '何から始めればいい？', reply: [
          { who: 'ban', name: BAN, text: '護符を書くことからさ。派手な術はいらない。' },
          { who: 'ban', name: BAN, text: '目の前の一軒を、確かに護る。それが祈祷師の仕事だろう？' },
        ]},
      ]},
      { who: 'ban', name: BAN, text: '半紙と墨を貸そう。護符を書いたら、家のまわりに寄ってくる灯を鎮めておいで。二つでいい。' },
      { who: 'ban', name: BAN, text: '地味な仕事だよ。誰にも褒められやしない。……でもね、こういう仕事がいちばん大事なんだ。' },
    ],
  },
  kitoshi_1_report: {
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, fx: 'appear', text: 'おかえり。タエさんから、もう電話があったよ。ゆうべは久しぶりに、ぐっすり眠れたってさ。' },
      { who: 'ban', name: BAN, text: '家鳴りも、まだちゃんと鳴いてるそうだ。寝る前に小さく、一度だけ。「おやすみ」って言ってるみたいだって。' },
      { who: 'ban', dim: true, text: '店主は、少しだけ目を細めた。' },
      { who: 'ban', name: BAN, text: '護符は、貼ったら終わりじゃない。墨は薄れるし、家は古びる。また貼りに行くんだよ。何度でも。' },
      { who: 'ban', name: BAN, text: 'それと、タエさんが、ぜひお礼をしたいって。そのうち顔を見せてあげな。' },
      { who: 'ban', name: BAN, text: '「{rankName}」にしちゃ、いい仕事だった。' },
    ],
  },

  // 神子「布の下の鏡」
  miko_1_accept: {
    title: '神子の章 一　布の下の鏡',
    lines: [
      { bg: 'interior', text: '店に入ったとたん、耳の奥で、鈴の音とは違う何かが鳴った。', fx: 'bell' },
      { text: '――みつけた。' },
      { who: 'ban', name: BAN, fx: 'appear', text: '……どうしたい、そんな顔して。' },
      { who: 'ban', dim: true, text: '声は、店主の帯のあたりから聞こえた。布に包まれた、小さな手鏡。', choices: [
        { text: 'その鏡が、話しかけてくる', reply: [
          { who: 'ban', name: BAN, text: '鏡が？　……へえ。わたしには、何も聞こえないけどねえ。' },
          { who: 'ban', dim: true, text: '店主は笑った。けれど、鏡を包む布を、ほんの少しきつく結び直した。' },
        ]},
        { text: '（黙っておく）', reply: [
          { who: 'ban', dim: true, text: '聞こえたことを、口にするべきか。あなたは、まだ判じかねた。' },
          { who: 'ban', name: BAN, text: '言いたくないことは、言わなくていい。神子ってのは、何を伝えて何を留めるかを選ぶ者だからね。' },
        ]},
      ]},
      { text: '――北へ。灯がふたつ、迷っている。' },
      { who: 'ban', name: BAN, text: '何が聞こえたにせよ、だ。その声がほんとうに神さまのものか、それとも別の何かか。判じるのは、あんたの仕事だよ。' },
      { who: 'ban', name: BAN, text: 'まずは声のとおりに動いてみな。当たっていたなら、それもひとつの答えさ。' },
    ],
  },
  miko_1_report: {
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, fx: 'appear', text: 'おかえり。……声は、当たっていたかい。' },
      { who: 'ban', dim: true, text: '確かに、灯はふたつ迷っていた。鎮めると、声は満足げに黙りこんだ。' },
      { who: 'ban', name: BAN, text: 'そうかい。なら、しばらくはその声に付き合ってやるといい。' },
      { who: 'ban', name: BAN, text: 'ただ、覚えておきな。当たる声が、いつも正しい声とは限らない。' },
      { text: '帰りぎわ、ふと振り返る。店主が布の端をめくり、鏡をのぞきこんでいた。' },
      { fx: 'shadow', text: '鏡の中で、何か赤いものが、笑った気がした。' },
    ],
  },

  // 妖術師「拗ねた提灯」
  yojutsushi_1_accept: {
    title: '妖術の章 一　拗ねた提灯',
    lines: [
      { bg: 'interior', text: '店の隅に積まれた、古い提灯の山。そのひとつが、ぎょろりと目を開けた。' },
      { who: 'tomoshimaru', name: '提灯', fx: 'appear', text: '……なんだよ。じろじろ見んな。' },
      { who: 'ban', side: 'tomoshimaru', name: BAN, fx: 'appear', text: '灯丸（ともしまる）っていうのさ。提灯の付喪神でね。祭りに出なくなってから、もう何十年も灯されてない。' },
      { who: 'ban', side: 'tomoshimaru', name: BAN, text: 'それで、すっかり拗ねちまって。' },
      { who: 'tomoshimaru', side: 'ban', name: '灯丸', text: '拗ねてねえし。灯されたくもねえし。' },
      { who: 'ban', side: 'tomoshimaru', name: BAN, text: 'あんた、妖術師の素質があるんだろう。こいつと話をつけてごらん。妖術師の最初の仕事は、取引さ。', choices: [
        { text: '何が欲しい？', reply: [
          { who: 'tomoshimaru', side: 'ban', name: '灯丸', text: '……。' },
          { who: 'tomoshimaru', side: 'ban', name: '灯丸', text: '……夜の町。昔は祭りの晩に、町じゅうを照らしてたんだ。今の町がどうなってるか、見てみたい。' },
        ]},
        { text: '契約してくれたら、灯してあげる', reply: [
          { who: 'tomoshimaru', side: 'ban', name: '灯丸', text: '安く見んな。灯されるだけなら、ろうそく一本で足りるんだよ。' },
          { who: 'tomoshimaru', side: 'ban', name: '灯丸', text: '……おれが欲しいのは、夜の町だ。今の町を、見てみたい。' },
        ]},
      ]},
      { who: 'ban', side: 'tomoshimaru', name: BAN, text: 'だそうだ。どうする、{rankName}さん。' },
      { who: 'tomoshimaru', side: 'ban', dim: true, text: 'あなたは灯丸を手に取った。紙越しに、ほんのりと温かい。' },
      { who: 'tomoshimaru', side: 'ban', name: '灯丸', text: '契りは契りだぞ。おれに町を見せる。代わりに、おれはお前の足元を照らしてやる。……破ったら、焦がすからな。' },
      { who: 'ban', side: 'tomoshimaru', name: BAN, text: 'いい取引だ。じゃあ手始めに、灯を二つ招いておいで。灯丸がいれば、迷った灯も寄ってくる。' },
    ],
  },
  yojutsushi_1_report: {
    lines: [
      { bg: 'interior', who: 'tomoshimaru', name: '灯丸', fx: 'appear', text: 'おい、聞けよ！　町が、すげえ明るいんだ！　夜なのに、四角い光がずらっと並んでて！' },
      { who: 'ban', side: 'tomoshimaru', name: BAN, fx: 'appear', text: '自動販売機だろう、それは。' },
      { who: 'tomoshimaru', side: 'ban', name: '灯丸', text: '……知ってたし。' },
      { who: 'ban', side: 'tomoshimaru', name: BAN, text: 'ふふ。契りは、ちゃんと守られたみたいだね。妖術師にとっては、それがいちばんの財産さ。' },
      { who: 'ban', side: 'tomoshimaru', name: BAN, text: '灯丸は、あんたに預けるよ。……いや、違うね。灯丸が、あんたを選んだんだ。' },
      { who: 'tomoshimaru', side: 'ban', name: '灯丸', text: '選んでねえし。……次は、もっと遠くの町な。' },
    ],
  },

  // 山伏「草鞋の紐」
  yamabushi_1_accept: {
    title: '山伏の章 一　草鞋の紐',
    lines: [
      { bg: 'interior', text: '店の戸が、勢いよく開いた。', fx: 'bell' },
      { who: 'tamaki', name: '？？？', fx: 'appear', text: 'よっ、番さん！　頼まれてた鈴、山から持ってきたよ。' },
      { who: 'tamaki', dim: true, text: '泥のついた長靴に、腕には蔓のような紋。首から、小さな法螺貝を下げている。' },
      { who: 'ban', side: 'tamaki', name: BAN, fx: 'appear', text: '環。ちょうどいい。こっちは新しい客でね。山伏の素質があるらしい。' },
      { who: 'tamaki', side: 'ban', name: '？？？', text: 'へえ！　……ふうん。でも、まだ足が町の足だね。', choices: [
        { text: '町の足？', reply: [
          { who: 'tamaki', side: 'ban', name: '？？？', text: '地面を踏んでない足ってこと。画面ばっかり見て、同じ道を歩いてるでしょ。' },
        ]},
        { text: 'あなたは？', reply: [
          { who: 'tamaki', side: 'ban', name: '？？？', text: 'ああ、ごめんごめん。' },
        ]},
      ]},
      { who: 'tamaki', side: 'ban', name: '環', text: 'あたしは環（たまき）。里開きをやってる。山奥の廃村にさ、行き場のない妖の居場所を作ってんの。' },
      { who: 'tamaki', side: 'ban', name: '環', text: '山伏の修行は、机じゃできないよ。歩いて、出会って、近づく。そうすると、妖のほうからも近づいてくる。' },
      { who: 'ban', side: 'tamaki', name: BAN, text: 'というわけで、依頼だ。町を歩いて、灯を三つ結んでおいで。同じ道ばかり歩くんじゃないよ。' },
      { who: 'tamaki', side: 'ban', name: '環', text: '草鞋の紐、しっかり結んでね。……あ、スニーカーか。' },
    ],
  },
  yamabushi_1_report: {
    lines: [
      { bg: 'interior', who: 'tamaki', name: '環', fx: 'appear', text: 'おかえり！　どう、足の裏、変わった気がしない？' },
      { who: 'tamaki', dim: true, text: '言われてみれば、いつもの町の、知らなかった路地をいくつも覚えていた。' },
      { who: 'ban', side: 'tamaki', name: BAN, fx: 'appear', text: '三つ、ちゃんと結べたね。歩いた分だけ、縫い目は近くなる。' },
      { who: 'tamaki', side: 'ban', name: '環', text: 'いい顔になった。今度、あたしの里にもおいでよ。もう誰も住んでない山の村。妖たちが待ってる。' },
      { who: 'ban', side: 'tamaki', name: BAN, text: '環の里は遠いよ。もうちょっと足を鍛えてからにしな。' },
      { who: 'tamaki', side: 'ban', name: '環', text: '番さんは心配性だなあ。……じゃ、「{rankName}」さん。また山で。' },
    ],
  },

  // 呪術師「名を写す」
  jujutsushi_1_accept: {
    title: '呪術の章 一　名を写す',
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, fx: 'appear', text: 'あんたには、これを見せておこうか。' },
      { who: 'ban', dim: true, text: '店主が奥から出してきたのは、表紙のすり切れた帳面だった。中は、どの頁も白紙。' },
      { who: 'ban', name: BAN, text: '「紋帳（もんちょう）」さ。妖に触れた者が持つと、その妖の紋が浮かぶ。名前の、もうひとつ奥にある形がね。', choices: [
        { text: '紋を写すと、どうなる？', reply: [
          { who: 'ban', name: BAN, text: '妖の力を、少しだけ写し取れる。呪を編むための字を、ひとつ覚えるようなもんさ。' },
        ]},
        { text: '前の持ち主は？', reply: [
          { who: 'ban', name: BAN, text: '何人かいたよ。みんな、いい呪術師だった。' },
          { who: 'ban', name: BAN, text: '……最後のほうは、自分の名前の書き方を忘れてたけどね。' },
        ]},
      ]},
      { who: 'ban', name: BAN, text: '書けば、世界は書き換わる。でも、書き換える者もまた、書き換えられる。それだけは覚えておきな。' },
      { who: 'ban', name: BAN, text: 'まずは灯を二つ結んで、紋を写してごらん。小さな妖の紋は、小さくて素直だ。手習いにはちょうどいい。' },
      { who: 'ban', dim: true, text: '帳面を受け取ると、白い頁が、かすかに温かかった。' },
    ],
  },
  jujutsushi_1_report: {
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, fx: 'appear', text: '見せてごらん。' },
      { who: 'ban', dim: true, text: '白紙だった頁に、紋が二つ浮かんでいた。渦のような形と、雫のような形。' },
      { who: 'ban', name: BAN, text: 'きれいに写せてる。初めてにしちゃ上出来だよ。' },
      { who: 'ban', name: BAN, text: 'その紋に名を添えれば、呪の一文字になる。字が増えるほど、編める呪も増えていく。' },
      { who: 'ban', dim: true, text: 'ふと、帳面の最初の頁に目がとまった。そこにも紋がひとつ、薄く残っている。丸くて大きな、顔のような形。' },
      { who: 'ban', name: BAN, fx: 'shadow', text: '……ああ、それは前の持ち主が写したやつさ。気にしなくていい。……今はね。' },
    ],
  },
  /* ---- 催し：松之山温泉 雪女まつり 2027「鏡ヶ池の雪女」 ----
   * 典拠と設定は冊子『鏡ヶ池の雪女 ── 雪呼びの姫と眷属たち』に合わせる。
   * 姫は京子の生まれ変わりではなく、京子の悲しみを映した鏡が生んだ別の存在（伝説は書き換えない）。 */
  yuki_open: {
    title: '催し　鏡ヶ池の雪女',
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, fx: 'appear', text: 'ちょうどいいところに来た。松之山から便りが届いてね。' },
      { who: 'ban', dim: true, text: '番が差し出した封筒には、押し花がひとつ挟まっていた。雪の中でも咲くという、紅い水仙。' },
      { who: 'ban', name: BAN, text: '新潟の山あいの、湯の街さ。この時季は、軒まで雪に埋もれる。' },
      { who: 'ban', name: BAN, text: '雪は今年も、ちゃんと積もった。なのに「姫が還ってこない」と書いてある。', choices: [
        { text: '姫って？', reply: [
          { bg: 'kagami', who: 'ban', name: BAN, text: 'あの土地には、鏡ヶ池という池があってね。水のおもてに母の面影を見て、娘がひとり身を投げたという、古い話が残ってる。形見の鏡も、池の底に沈んだ。' },
          { who: 'ban', name: BAN, text: '姫は、その娘じゃない。池の底の鏡が、冬の空を映しつづけて生んだ子さ。娘の悲しみを映した、鏡の子だよ。' },
          { who: 'ban', name: BAN, text: '呼ばれれば、眷属を連れて還ってくる。呼ばれねば、来ない。' },
          { bg: 'interior', who: 'ban', name: BAN, text: '……さて、話を戻そう。' },
        ]},
        { text: '還ってこないと、どうなる？', reply: [
          { who: 'ban', name: BAN, text: '雪呼びの姫は、雪と冬の暮らしを見守る妖だ。人を凍えさせる雪女とは違う。' },
          { who: 'ban', name: BAN, text: '姫の来ない冬は、雪がただの重たい白になる。……湯の街の人たちは、それを知ってるのさ。' },
        ]},
      ]},
      { who: 'ban', name: BAN, text: '眷属たちが、湯の街のあちこちに散らばってるらしい。行列の先触れも、湯気の娘も、雪解けの使いも。' },
      { who: 'ban', name: BAN, text: {
        exorcist:     '一体ずつ鎮めて、姫のもとへ送っておくれ。荒らすんじゃない。迷子を帰すのさ。',
        supernatural: '一体ずつ契って、行列に迎えておくれ。姫が還る道を、眷属たちと作るんだ。',
      }},
      { who: 'ban', dim: true, text: '番は帯の手鏡に手をかけて、やめた。代わりに棚の奥から、小さな古い手鏡を取り出した。' },
      { who: 'ban', name: BAN, text: 'これを持っていきな。この鏡ごしなら、松之山にいても、わたしに声が届く。' },
      { who: 'ban', name: BAN, text: '眷属がそろったら、この鏡に冬の空を映すんだ。それが、姫を呼ぶ作法さ。' },
      { who: 'ban', name: BAN, text: '依頼帳に載せておいたよ。向こうに着いたら、まずは湯の街を歩いてごらん。' },
    ],
  },

  yuki_1_accept: {
    lines: [
      { bg: 'interior', who: 'ban', name: BAN, text: '湯の街に着いたら、地図を見てごらん。立ち寄り所に印をつけておいた。' },
      { who: 'ban', name: BAN, text: '雪道は滑る。足元に気をつけるんだよ。眷属は逃げやしない。……たぶんね。' },
    ],
  },
  yuki_spot_onsengai: {
    title: '松之山温泉　湯の街',
    lines: [
      { bg: 'snow', text: '湯けむりが、雪の壁のあいだを白く流れていく。' },
      { text: '硫黄の匂いに混じって、どこかで子どもの笑い声がした。振り向くと、雪の上に小さな足跡が続いている。' },
      { text: '足跡は、店の軒先でふっと途切れていた。' },
      { text: '懐の手鏡が、かすかに冷たくなった。' },
    ],
  },
  yuki_spot_kagami_no_yu: {
    title: '凌雲閣「鏡の湯」',
    lines: [
      { bg: 'snow', text: '「鏡の湯」。この湯の源泉の名は、近くの鏡ヶ池にちなむという。' },
      { bg: 'kagami', text: '湯けむりの向こうに、凍った池のおもてを見た気がした。鏡のように、冬の空を映している。' },
      { text: '――ちりん。懐の手鏡が、小さく鳴った。', fx: 'bell' },
      { who: 'ban', name: BAN, text: 'そこが、姫の道行きの出発地さ。……いい場所に立ったね。' },
    ],
  },
  yuki_1_report: {
    lines: [
      { bg: 'snow', text: '手鏡を覗くと、雪景色の向こうに番の顔が映った。' },
      { who: 'ban', name: BAN, fx: 'appear', text: '着いたね。……いい湯の匂いがする。羨ましいねえ。' },
      { who: 'ban', name: BAN, text: '小さな足跡を見たかい？　それは雪太郎さ。姫の先触れだよ。' },
    ],
  },

  yuki_2_accept: {
    lines: [
      { bg: 'irori', who: 'ban', name: BAN, text: '雪太郎は、雪の夜に里へ来て、春に去る子だ。囲炉裏のそばで眠って、朝にはもう居ない。' },
      { who: 'ban', name: BAN, text: '暖かい冬には来ない。雪太郎の来ない年は、雪も来ないと言われてる。' },
      { who: 'ban', name: BAN, text: '行列のいちばん前を歩くのが、あの子の役目さ。見つけたら、そっと{act}しておやり。' },
    ],
  },
  yuki_2_report: {
    lines: [
      { bg: 'irori', who: 'yukitaro', fx: 'appear', text: '手鏡の中で、小さな影がぴょこんと跳ねた。雪太郎が、鏡の縁に腰かけている。' },
      { who: 'ban', side: 'yukitaro', name: BAN, text: 'おや、懐かれたね。先触れがいれば、行列は歩きだせる。' },
      { who: 'ban', name: BAN, text: '次は湯気の娘だ。……あの子は少し、気難しいよ。' },
    ],
  },

  yuki_3_accept: {
    lines: [
      { bg: 'snow', who: 'ban', name: BAN, text: 'つらら女房は、氷柱から生まれた娘たちさ。湯に触れれば消えてしまう。' },
      { who: 'ban', name: BAN, text: 'だから里の者は、湯を直には与えなかった。桶に張った湯の、湯気だけを分けた。それを「湯の献上」という。' },
      { who: 'ban', name: BAN, text: 'ところが松之山じゃ、湯に入っても溶けない娘として語られてる。湯の街の娘は、湯に強いのかもしれないね。' },
      { who: 'ban', name: BAN, text: '湯気の立つ店を訪ねてごらん。' },
    ],
  },
  yuki_3_report: {
    lines: [
      { bg: 'snow', text: '手鏡のおもてが、湯気で白く曇った。' },
      { who: 'tsurara', fx: 'appear', text: '指でぬぐうと、曇りの奥で、細い娘がこちらを見て微笑んだ。' },
      { who: 'ban', side: 'tsurara', name: BAN, text: '湯気の挨拶さ。礼儀正しい子だろう。' },
      { who: 'ban', name: BAN, text: '残るは、雪解けの使いだけだ。' },
    ],
  },

  yuki_4_accept: {
    lines: [
      { bg: 'snow', who: 'ban', name: BAN, text: '雪虫は、白く小さくて、数の多い子らだ。手に取ると溶ける。' },
      { who: 'ban', name: BAN, text: '雪解けの空に舞って、姫が去る季節を里に知らせる。……吹雪の夜に道をなくした娘の魂が、姿を変えたものとも言われてる。' },
      { who: 'ban', name: BAN, text: 'だから、手荒に扱うんじゃないよ。一匹、迎えておいで。' },
    ],
  },
  yuki_4_report: {
    lines: [
      { bg: 'snow', who: 'yukimushi', fx: 'appear', text: '手鏡の上を、白い粒がひとつ、ふわりと横切った。雪ではない。羽がある。' },
      { who: 'ban', side: 'yukimushi', name: BAN, text: '……揃ったね。先触れ、湯気の娘、雪解けの使い。' },
      { who: 'ban', name: BAN, text: '湯の街には、ほかにも眷属がいるかもしれない。地図の印を、残らず回っておいで。全部そろったら――' },
      { who: 'ban', name: BAN, fx: 'bell', text: '姫を呼ぶ番だ。' },
    ],
  },

  yuki_5_accept: {
    lines: [
      { bg: 'snow', who: 'ban', name: BAN, text: '眷属がそろったら、手鏡を掲げて、冬の空を映してごらん。' },
      { who: 'ban', name: BAN, text: '空を映す鏡は、映したものを地に呼ぶ。冬雲を映せば雲が降り、雪を映せば雪が降る。' },
      { who: 'ban', name: BAN, text: 'そして空を映す手鏡に、姫は応える。……呼ばれねば来ない子だ。ちゃんと、呼んでおやり。' },
    ],
  },
  yuki_5_report: {
    title: '雪呼び',
    lines: [
      { bg: 'snow', text: '掲げた手鏡に、灰色の冬空が映った。' },
      { text: 'ひとひら、雪が落ちた。それから音もなく、湯の街いっぱいに雪が降りはじめた。' },
      { who: 'hime', fx: 'appear', text: '雪の向こうに、白い単衣の女が立っていた。背は高く、肌は透きとおって、見つめれば消えてしまいそうだった。' },
      { who: 'hime', name: '雪呼びの姫', text: '……呼んだのは、あなた？' },
      { who: 'hime', name: '雪呼びの姫', text: '眷属たちを、連れてきてくれたのね。この子たち、湯の匂いが好きで、すぐ迷子になるの。' },
      { bg: 'kagami', who: 'hime', name: '雪呼びの姫', text: '私は、池の底の鏡が見ていた冬の空。悲しみを映した鏡から生まれたけれど、悲しみそのものではないの。' },
      { bg: 'snow', who: 'hime', name: '雪呼びの姫', text: '呼んでくれる人がいる限り、私は還ってくる。雪と、冬の暮らしを見守りに。' },
      { who: 'hime', text: '姫は、手鏡の向こうの誰かに気づいたように、ふと目を細めた。' },
      { who: 'hime', name: '雪呼びの姫', text: '……その鏡の持ち主にも、よろしく。あの人の鏡も、ずいぶん長く、空を映してきたのね。' },
      { who: 'ban', side: 'hime', name: BAN, text: '……さあてね。何のことやら。' },
      { who: 'ban', side: 'hime', fx: 'shadow', text: '手鏡に映った番の影が、一瞬だけ、赤く大きく揺らいだ気がした。' },
      { who: 'ban', name: BAN, text: 'おつかれさん。姫が還った湯の街は、きっといい冬になる。' },
      { who: 'ban', name: BAN, text: '図鑑のスタンプ帳を、ビジターセンターで見せておやり。湯の街の人たちが、待ってるよ。' },
    ],
  },
};

/* ------------------------------------------------------------
 * 場面の再生
 * ------------------------------------------------------------ */
const _scene = { el: null, queue: [], idx: 0, typing: null, onEnd: null, waitingChoice: false, starting: false };

function _storyEnsureDom() {
  if (_scene.el) return _scene.el;
  const el = document.createElement('div');
  el.className = 'modal-overlay story-overlay';
  el.id = 'story-overlay';
  el.innerHTML = `
    <div class="story-bg" id="story-bg"></div>
    <div class="story-shadow" id="story-shadow"></div>
    <div class="story-sprites" id="story-sprites"></div>
    <div class="story-title" id="story-title"></div>
    <button class="story-skip" id="story-skip" type="button">スキップ ▶▶</button>
    <div class="story-box" id="story-box">
      <div class="story-name" id="story-name"></div>
      <div class="story-text" id="story-text"></div>
      <div class="story-choices" id="story-choices"></div>
      <div class="story-next" id="story-next">▼</div>
    </div>`;
  document.body.appendChild(el);
  el.querySelector('#story-box').addEventListener('click', _storyAdvance);
  el.querySelector('#story-sprites').addEventListener('click', _storyAdvance);
  el.querySelector('#story-bg').addEventListener('click', _storyAdvance);
  el.querySelector('#story-skip').addEventListener('click', (e) => { e.stopPropagation(); _scene.skipped = true; _storyEnd(); });
  _scene.el = el;
  return el;
}

function _storyFill(text, ctx) {
  const raw = typeof text === 'string' ? text : (text?.[ctx.faction] ?? text?.exorcist ?? '');
  return raw.replace(/\{(\w+)\}/g, (m, k) => ctx.vars[k] ?? m);
}

function _storySeen() {
  try { return new Set(JSON.parse(localStorage.getItem(STORY_SEEN_KEY) || '[]')); } catch { return new Set(); }
}
function _storyMarkSeen(id) {
  try { const s = _storySeen(); s.add(id); localStorage.setItem(STORY_SEEN_KEY, JSON.stringify([...s])); } catch {}
}

/* ---- 画像の先読み ----
 * 背景・立ち絵は 1 枚 100〜300KB の画像。行が切り替わってから読み込み・展開を始めると、
 * スマホではその間セリフ送りごと止まって見える。場面に入る前に、使う画像を全部読み込んで展開しておく */
const _storyImgs = new Map();   // url -> Promise（展開済みの Image を持っておく）

function _storyPreload(url) {
  if (!url) return Promise.resolve();
  if (_storyImgs.has(url)) return _storyImgs.get(url);
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  const p = (img.decode ? img.decode() : new Promise((r, j) => { img.onload = r; img.onerror = j; }))
    .then(() => img, () => { _storyImgs.delete(url); return null; });
  _storyImgs.set(url, p);
  return p;
}

/** 場面で使う背景・立ち絵の URL（選択肢の返答の行も含む） */
function _storySceneUrls(sc) {
  const urls = new Set();
  const visit = (lines) => {
    for (const l of lines || []) {
      if (l.bg) urls.add(STORY_ASSETS.bg[l.bg]);
      for (const k of [l.who, l.side]) if (k && STORY_ASSETS.sprite[k]) urls.add(STORY_ASSETS.sprite[k]);
      for (const ch of l.choices || []) visit(ch.reply);
    }
  };
  visit(sc.lines);
  return [...urls].filter(Boolean);
}

/** 場面の画像を先に読んでおく（受注・報告の前など、再生しそうな場面で呼んでよい） */
function preloadScene(id) {
  const sc = SCENES[id];
  return sc ? Promise.all(_storySceneUrls(sc).map(_storyPreload)) : Promise.resolve();
}

/** 地図が出て落ち着いたころに、いちばんよく使う店の背景と店主の立ち絵を読んでおく */
function _storyWarmUp() {
  const go = () => { _storyPreload(STORY_ASSETS.bg.interior); _storyPreload(STORY_ASSETS.sprite.ban); };
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 8000 });
  else setTimeout(go, 4000);
}
window.addEventListener('load', () => setTimeout(_storyWarmUp, 3000));

const STORY_FIRST_LINE_WAIT_MS = 600;   // 最初の行の画像を待つ上限（電波が悪くても場面は始める）

/** 場面を再生する。終わったら onEnd を呼ぶ */
function playScene(id, onEnd) {
  const sc = SCENES[id];
  if (!sc) { onEnd?.(); return; }
  const el = _storyEnsureDom();
  _scene.queue = [...sc.lines];
  _scene.idx = 0;
  _scene.onEnd = onEnd || null;
  _scene.id = id;
  _scene.skipped = false;
  _scene.ctx = _storyCtx();
  track('story_start', { scene: id });
  const token = (_scene.token = (_scene.token || 0) + 1);
  const title = el.querySelector('#story-title');
  title.textContent = sc.title || '';
  title.classList.toggle('show', !!sc.title);
  el.querySelectorAll('.story-sprite').forEach((img) => img.classList.remove('show', 'appear'));
  el.querySelector('#story-text').textContent = '';
  el.querySelector('#story-name').style.visibility = 'hidden';
  el.querySelector('#story-choices').innerHTML = '';
  el.querySelector('#story-next').style.visibility = 'hidden';
  el.classList.add('show');
  _scene.starting = true;   // 最初の行が出るまでのタップは受けない（1 行目を飛ばさない）

  // 場面の画像を全部読み始め、最初の行の画像がそろうまで（最大 0.6 秒）待ってから始める
  const all = preloadScene(id);
  const first = sc.lines[0] || {};
  const firstUrls = [first.bg && STORY_ASSETS.bg[first.bg], ...[first.who, first.side].map((k) => k && STORY_ASSETS.sprite[k])].filter(Boolean);
  const firstReady = Promise.all(firstUrls.map(_storyPreload));
  Promise.race([firstReady, new Promise((r) => setTimeout(r, STORY_FIRST_LINE_WAIT_MS))]).then(() => {
    if (_scene.token !== token || !el.classList.contains('show')) return;   // 待っている間に閉じた・次の場面が始まった
    _scene.starting = false;
    _storyShowLine();
  });
  return all;
}

function _storyShowLine() {
  const el = _scene.el;
  const line = _scene.queue[_scene.idx];
  if (!line) { _storyEnd(); return; }
  if (_scene.idx > 0) el.querySelector('#story-title').classList.remove('show');

  if (line.bg) el.querySelector('#story-bg').style.backgroundImage = `url(${STORY_ASSETS.bg[line.bg]})`;

  _storyStage(line);

  const shadow = el.querySelector('#story-shadow');
  shadow.classList.remove('on'); void shadow.offsetWidth;
  if (line.fx === 'shadow') shadow.classList.add('on');
  if (line.fx === 'bell') { el.classList.remove('bell'); void el.offsetWidth; el.classList.add('bell'); }

  const nameEl = el.querySelector('#story-name');
  nameEl.textContent = line.name || '';
  nameEl.style.visibility = line.name ? 'visible' : 'hidden';
  el.querySelector('#story-text').classList.toggle('narration', !line.name);

  const choicesEl = el.querySelector('#story-choices');
  choicesEl.innerHTML = '';
  _scene.waitingChoice = false;
  el.querySelector('#story-next').style.visibility = 'hidden';

  _storyType(_storyFill(line.text, _scene.ctx), () => {
    if (line.choices?.length) {
      _scene.waitingChoice = true;
      for (const ch of line.choices) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'story-choice';
        b.textContent = ch.text;
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          _scene.queue.splice(_scene.idx + 1, 0, ...(ch.reply || []));
          _scene.waitingChoice = false;
          _scene.idx++;
          _storyShowLine();
        });
        choicesEl.appendChild(b);
      }
    } else {
      el.querySelector('#story-next').style.visibility = 'visible';
    }
  });
}

/** 立ち絵の配置。人物ごとに img を一枚持ち、出入り・明暗・立ち位置だけを切り替える（ちらつかない） */
function _storyStage(line) {
  const box = _scene.el.querySelector('#story-sprites');
  const present = [line.who, line.side].filter((k) => k && STORY_ASSETS.sprite[k]);
  const pair = present.length === 2;
  for (const key of present) {
    let img = box.querySelector(`[data-key="${key}"]`);
    if (!img) {
      img = document.createElement('img');
      img.className = 'story-sprite' + (STORY_SMALL_SPRITES.has(key) ? ' small' : '');
      img.dataset.key = key;
      img.alt = '';
      img.src = STORY_ASSETS.sprite[key];
      box.appendChild(img);
    }
    const pos = !pair ? 'pos-c' : (key === 'ban' || (key === line.side && line.who !== 'ban') ? 'pos-l' : 'pos-r');
    img.classList.remove('pos-c', 'pos-l', 'pos-r');
    img.classList.add(pos);
    if (!img.classList.contains('show') || (line.fx === 'appear' && key === line.who)) {
      img.classList.remove('appear'); void img.offsetWidth;
      img.classList.add('show', 'appear');
    }
    img.classList.toggle('dim', key !== line.who || !!line.dim);
  }
  box.querySelectorAll('.story-sprite').forEach((img) => {
    if (!present.includes(img.dataset.key)) img.classList.remove('show', 'appear');
  });
}

const STORY_CHAR_MS = 38;   // 1 文字あたりの時間

/** 文字送り。何文字出すかは経過時間で決めるので、端末が一瞬詰まっても遅れを持ち越さず、すぐ追いつく */
function _storyType(text, done) {
  const t = _scene.el.querySelector('#story-text');
  clearTimeout(_scene.typing?.timer);
  t.textContent = '';
  const start = performance.now();
  let shown = 0;
  const typing = { timer: null, text, done };
  _scene.typing = typing;
  const step = () => {
    if (_scene.typing !== typing) return;
    const n = Math.min(text.length, Math.floor((performance.now() - start) / STORY_CHAR_MS) + 1);
    if (n !== shown) { shown = n; t.textContent = text.slice(0, n); }
    if (n >= text.length) { _scene.typing = null; done(); return; }
    typing.timer = setTimeout(step, STORY_CHAR_MS);
  };
  step();
}

function _storyAdvance() {
  if (_scene.starting) return;
  if (_scene.typing) {
    // 文字送りの途中なら、全文を出す
    clearTimeout(_scene.typing.timer);
    const { text, done } = _scene.typing;
    _scene.typing = null;
    _scene.el.querySelector('#story-text').textContent = text;
    done();
    return;
  }
  if (_scene.waitingChoice) return;
  _scene.idx++;
  _storyShowLine();
}

function _storyEnd() {
  clearTimeout(_scene.typing?.timer);
  _scene.token = (_scene.token || 0) + 1;   // 最初の行を待っている途中で閉じたら、始めない
  _scene.starting = false;
  _scene.typing = null;
  if (_scene.id) {
    _storyMarkSeen(_scene.id);
    track('story_end', { scene: _scene.id, skipped: !!_scene.skipped, line: Math.min(_scene.idx, _scene.queue.length), lines: _scene.queue.length });
  }
  _scene.el?.classList.remove('show', 'bell');
  const cb = _scene.onEnd;
  _scene.onEnd = null;
  cb?.();
}

/* ------------------------------------------------------------
 * 妖怪屋（依頼帳）
 * ------------------------------------------------------------ */
const _shop = { el: null, data: null, busy: false, tab: 'quests' };
const ITEM_IMG = (id) => `assets/items/${id}.webp`;

const SHOP_GREETINGS = [
  'いらっしゃい。今日はどの依頼にする？',
  '腕に見合う仕事を選びな。無理は禁物だよ。',
  '縫い目の綻びは待っちゃくれない。さあ、どれにする？',
  'おや、また来たね。茶でも出そうか。……冗談さ。',
];

function _shopEnsureDom() {
  if (_shop.el) return _shop.el;
  const el = document.createElement('div');
  el.className = 'modal-overlay shop-overlay';
  el.id = 'shop-overlay';
  el.innerHTML = `
    <div class="shop-bg"></div>
    <div class="shop-sprite-wrap"><img class="shop-sprite" src="${STORY_ASSETS.sprite.ban}" alt="朱野 番"></div>
    <div class="shop-bubble" id="shop-bubble"></div>
    <button class="shop-close" type="button" aria-label="店を出る">×</button>
    <div class="shop-ledger">
      <div class="shop-head">
        <div class="shop-title">妖 怪 屋 <span id="shop-title-sub">依頼帳</span></div>
        <div class="shop-status" id="shop-status"></div>
        <div class="shop-tabs" role="tablist">
          <button type="button" data-tab="quests" class="active">依頼帳</button>
          <button type="button" data-tab="errands">使い</button>
          <button type="button" data-tab="shelf">品の棚</button>
          <button type="button" data-tab="titles">称号</button>
          <button type="button" data-tab="goods">品を買う</button>
        </div>
      </div>
      <div class="shop-list" id="shop-list"></div>
    </div>`;
  document.body.appendChild(el);
  el.querySelector('.shop-close').addEventListener('click', closeShop);
  el.querySelectorAll('.shop-tabs button').forEach((b) => b.addEventListener('click', () => {
    _shop.tab = b.dataset.tab;
    if (_shop.data) _shopRender();
  }));
  _shop.el = el;
  return el;
}

async function _shopFetch() {
  try {
    _shop.data = await apiGet(`/quests?deviceId=${encodeURIComponent(DEVICE_ID)}`);
  } catch (e) {
    console.warn('[shop] quests fetch failed', e);
  }
  _updateShopBadge();
  return _shop.data;
}

/** 妖怪屋を開く */
async function openShop(tab = 'quests') {
  const el = _shopEnsureDom();
  _shop.tab = tab;
  el.classList.add('show');
  el.querySelector('#shop-bubble').textContent = SHOP_GREETINGS[Math.floor(Math.random() * SHOP_GREETINGS.length)];
  el.querySelector('#shop-list').innerHTML = '<div class="shop-empty">依頼帳をめくっている…</div>';
  const data = await _shopFetch();
  if (!data) {
    el.querySelector('#shop-list').innerHTML = '<div class="shop-empty">依頼帳を開けなかった。電波の良い場所で、もう一度。</div>';
    return;
  }
  _shopRender();
}

function closeShop() {
  _shop.el?.classList.remove('show');
}

const QUEST_STATE_ORDER = { ready: 0, active: 1, available: 2, locked: 3, done: 4 };
const QUEST_SECTION = {
  ready:     '報告できる依頼',
  active:    '受けている依頼',
  available: '受けられる依頼',
  locked:    'まだ受けられない依頼',
  done:      '済んだ依頼',
};

const SHOP_TAB_LABEL = { quests: '依頼帳', errands: '使い', shelf: '品の棚', titles: '称号', goods: '品を買う' };

function _shopRender() {
  const el = _shop.el;
  const d = _shop.data;
  const ctx = _storyCtx();
  el.querySelector('#shop-status').textContent =
    `ランク${d.rank}・${ctx.vars.rankName}　受注 ${d.active_count}/${d.active_limit}` + (d.title ? `　「${d.title}」` : '');
  el.querySelector('#shop-title-sub').textContent = SHOP_TAB_LABEL[_shop.tab];
  el.querySelectorAll('.shop-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === _shop.tab));

  const list = el.querySelector('#shop-list');
  list.innerHTML = '';
  list.scrollTop = 0;
  if (_shop.tab === 'shelf') { _shopRenderShelf(list, d); return; }
  if (_shop.tab === 'titles') { _shopRenderTitles(list, d); return; }
  if (_shop.tab === 'goods') { if (typeof shopGoodsRender === 'function') shopGoodsRender(list); return; }
  if (_shop.tab === 'errands') { if (typeof errandsRender === 'function') errandsRender(list); return; }
  if (d.daily) _shopRenderDaily(list, d.daily);
  _shopPreloadScenes(d.quests);
  const sorted = [...d.quests].sort((a, b) => (QUEST_STATE_ORDER[a.state] - QUEST_STATE_ORDER[b.state]) || (a.grade - b.grade));
  let lastState = null;
  for (const q of sorted) {
    if (q.state !== lastState) {
      const h = document.createElement('div');
      h.className = 'shop-section';
      h.textContent = QUEST_SECTION[q.state];
      list.appendChild(h);
      lastState = q.state;
    }
    list.appendChild(_shopCard(q));
  }
}

/** 受けられる・報告できる依頼の場面の画像を、押される前に読んでおく（押した直後にセリフが詰まらない） */
function _shopPreloadScenes(quests) {
  for (const q of quests || []) {
    if (q.state === 'available' && q.scenes?.accept) preloadScene(q.scenes.accept);
    if (q.state === 'ready' && q.scenes?.report) preloadScene(q.scenes.report);
  }
}

function _shopCard(q) {
  const card = document.createElement('div');
  card.className = `quest-card state-${q.state}`;

  const head = document.createElement('div');
  head.className = 'quest-head';
  const grade = document.createElement('span');
  grade.className = 'quest-grade';
  grade.textContent = q.grade_label;
  grade.title = `難度${q.grade_label}（ランク${q.required_rank}以上）`;
  const title = document.createElement('span');
  title.className = 'quest-title';
  title.textContent = q.title;
  head.append(grade, title);
  const tagText = q.kind === 'tutorial' ? '手ほどき' : (q.chapter || '');
  if (tagText) {
    const tag = document.createElement('span');
    tag.className = 'quest-tag' + (q.kind === 'story' ? ' story' : '') + (q.kind === 'event' ? ' event' : '');
    tag.textContent = tagText;
    head.appendChild(tag);
  }
  card.appendChild(head);

  const sum = document.createElement('div');
  sum.className = 'quest-summary';
  sum.textContent = q.summary;
  card.appendChild(sum);

  for (const o of q.objectives) {
    const row = document.createElement('div');
    row.className = 'quest-obj';
    const label = document.createElement('span');
    label.textContent = o.label;
    const count = document.createElement('span');
    count.className = 'quest-count';
    count.textContent = `${o.current}/${o.count}`;
    const bar = document.createElement('div');
    bar.className = 'quest-bar';
    const fill = document.createElement('div');
    fill.style.width = `${Math.round((o.current / o.count) * 100)}%`;
    bar.appendChild(fill);
    row.append(label, count, bar);
    card.appendChild(row);
  }

  const rw = document.createElement('div');
  rw.className = 'quest-reward';
  rw.textContent = `報酬：経験 +${q.rewards.exp}`
    + (q.rewards.title ? `・称号「${q.rewards.title}」` : '')
    + (q.rewards.item ? `・品「${q.rewards.item.name}」` : '')
    + (q.rewards.perk ? `・特典「${q.rewards.perk.title}」` : '');
  card.appendChild(rw);

  if (q.state === 'locked') {
    const lr = document.createElement('div');
    lr.className = 'quest-lock';
    lr.textContent = q.lock_reasons.join('／');
    card.appendChild(lr);
  }

  const btnLabel = { available: '依 頼 を 受 け る', ready: '報 告 す る' }[q.state];
  if (btnLabel) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quest-btn' + (q.state === 'ready' ? ' ready' : '');
    b.textContent = btnLabel;
    b.addEventListener('click', () => (q.state === 'ready' ? _shopReport(q) : _shopAccept(q)));
    card.appendChild(b);
  } else if (q.state === 'active') {
    const p = document.createElement('div');
    p.className = 'quest-hint';
    p.textContent = '目標を果たしたら、この店に報告に来ておくれ。';
    card.appendChild(p);
  }
  return card;
}

/* ---------- 今日のおつとめ（docs/quests.md） ---------- */
function _dailyCountText(t) {
  if (t.unit === 'm') return `${(t.current / 1000).toFixed(1)}/${(t.count / 1000).toFixed(0)}km`;
  return `${t.current}/${t.count}`;
}

function _shopRenderDaily(list, daily) {
  const h = document.createElement('div');
  h.className = 'shop-section';
  h.textContent = '今日のおつとめ';
  list.appendChild(h);

  const card = document.createElement('div');
  card.className = 'quest-card daily-card';
  const sum = document.createElement('div');
  sum.className = 'quest-summary';
  sum.textContent = '毎日のちょっとした頼まれごと。日付が変わると入れ替わるよ。受けなくても、果たせば数えておく。';
  card.appendChild(sum);

  for (const t of daily.tasks) {
    const row = document.createElement('div');
    row.className = `quest-obj daily-row state-${t.state}`;
    const label = document.createElement('span');
    label.textContent = t.label;
    const count = document.createElement('span');
    count.className = 'quest-count';
    count.textContent = t.state === 'claimed' ? '済' : _dailyCountText(t);
    const bar = document.createElement('div');
    bar.className = 'quest-bar';
    const fill = document.createElement('div');
    fill.style.width = `${Math.round((t.current / t.count) * 100)}%`;
    bar.appendChild(fill);
    row.append(label, count, bar);
    if (t.state === 'ready') {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quest-btn ready daily-btn';
      b.textContent = `受け取る（経験+${t.rewards.exp}・魄+${t.rewards.haku}）`;
      b.addEventListener('click', () => _dailyClaim(t.id, t.label));
      row.appendChild(b);
    }
    card.appendChild(row);
  }

  const bonus = document.createElement('div');
  bonus.className = `daily-bonus state-${daily.bonus.state}`;
  if (daily.bonus.state === 'ready') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quest-btn ready';
    b.textContent = `皆勤の褒美を受け取る（経験+${daily.bonus.exp}・魄+${daily.bonus.haku}）`;
    b.addEventListener('click', () => _dailyClaim('bonus', '皆勤の褒美'));
    bonus.appendChild(b);
  } else {
    bonus.textContent = daily.bonus.state === 'claimed'
      ? '今日のおつとめは、すべて済んだ。また明日おいで。'
      : `3つとも済ませたら、皆勤の褒美（経験+${daily.bonus.exp}・魄+${daily.bonus.haku}）`;
  }
  card.appendChild(bonus);
  list.appendChild(card);
}

async function _dailyClaim(taskId, label) {
  if (_shop.busy) return;
  _shop.busy = true;
  const res = await apiPost('/quests/daily/claim', { deviceId: DEVICE_ID, task_id: taskId, ...(state.debugMode ? { debug: true } : {}) });
  _shop.busy = false;
  if (!res.ok) {
    showToast(`受け取れない：${res.data?.error || 'エラー'}`);
    await _shopFetch(); _shopRender();
    return;
  }
  const r = res.data;
  await _shopFetch();
  _shopRender();
  const parts = [`経験 +${r.exp_gained}`];
  if (r.haku_gained) parts.push(`魄 +${r.haku_gained}`);
  showToast(`「${label}」を受け取った\n${parts.join('・')}`, 3000);
  if (r.rank_up) {
    const ctx = _storyCtx();
    showToast(`ランク${r.rank}に上がった ──「${ROLE_RANK_NAMES[ctx.role]?.[r.rank] ?? ''}」`, 3500);
    if (typeof _playerRank !== 'undefined') _playerRank = r.rank;
  }
}

/** 封印・歩行・使いで今日のおつとめを果たしたとき（応答の daily_done から呼ばれる） */
async function onDailyDone(taskIds) {
  const data = await _shopFetch();
  const tasks = data?.daily?.tasks || [];
  for (const id of taskIds) {
    const t = tasks.find((x) => x.id === id);
    if (t) showToast(`今日のおつとめ「${t.label}」を果たした\n妖怪屋で受け取れる`, 3500);
  }
}

async function _shopAccept(q) {
  if (_shop.busy) return;
  _shop.busy = true;
  const res = await apiPost('/quests/accept', { deviceId: DEVICE_ID, quest_id: q.id });
  _shop.busy = false;
  if (!res.ok) {
    const why = res.data?.reasons?.join('／') || res.data?.error || '受注できなかった';
    showToast(`受注できない：${why}`);
    await _shopFetch(); _shopRender();
    return;
  }
  track('quest_accept', { quest_id: q.id, quest_kind: q.kind || '' });
  await _shopFetch();
  const after = () => {
    _shopRender();
    showToast(`依頼「${q.title}」を受けた`);
    // はじめの一体は、店を閉じて人魂まで案内する（guide.js）
    if (q.id === 'tutorial_first' && typeof fcGuideStart === 'function') fcGuideStart();
  };
  if (q.scenes?.accept) { playScene(q.scenes.accept, after); } else { after(); }
}

async function _shopReport(q) {
  if (_shop.busy) return;
  _shop.busy = true;
  const res = await apiPost('/quests/report', { deviceId: DEVICE_ID, quest_id: q.id });
  _shop.busy = false;
  if (!res.ok) {
    showToast(`報告できない：${res.data?.error || 'エラー'}`);
    await _shopFetch(); _shopRender();
    return;
  }
  const r = res.data;
  track('quest_report', { quest_id: q.id, quest_kind: q.kind || '' });
  await _shopFetch();
  const after = () => {
    _shopRender();
    _showRewardCard(q, r);
    if (typeof refreshTitleHUD === 'function') refreshTitleHUD(r.title || undefined);
  };
  if (r.scene) { playScene(r.scene, after); } else { after(); }
}

/* ---------- 報酬の札（報告のあとに出す） ---------- */
function _showRewardCard(q, r) {
  const ov = document.createElement('div');
  ov.className = 'reward-overlay';
  const ctx = _storyCtx();
  const lines = [`経験 +${r.exp_gained}`];
  if (r.charms) {
    lines.push(`還り札を${r.charms}枚 手に入れた（魂の気を問い直せる）`);
    if (typeof _gq !== 'undefined') _gq.charms += r.charms;
  }
  if (r.rank_up) {
    lines.push(`ランク${r.rank}に上がった ──「${ROLE_RANK_NAMES[ctx.role]?.[r.rank] ?? ''}」`);
    // 新しく覚えたスキル
    if (typeof skillsUnlockedBetween === 'function') {
      const prev = { B: 'C', A: 'B', S: 'A', SS: 'S' }[r.rank] ?? 'C';
      const learned = skillsUnlockedBetween(prev, r.rank);
      if (learned.length) lines.push(`新しいスキル「${learned.map((s) => s.name).join('」「')}」を覚えた`);
      if (typeof _playerRank !== 'undefined') _playerRank = r.rank;
    }
  }
  ov.innerHTML = `
    <div class="reward-card">
      <div class="reward-head">依 頼 達 成</div>
      <div class="reward-quest"></div>
      ${r.item ? `<img class="reward-item-img" alt="">
      <div class="reward-item-name"></div>
      <div class="reward-item-desc"></div>` : ''}
      <div class="reward-lines"></div>
      ${r.title ? '<div class="reward-title"></div>' : ''}
      ${r.perk ? '<div class="reward-perk"></div>' : ''}
      <button type="button" class="quest-btn reward-ok">受 け 取 る</button>
    </div>`;
  ov.querySelector('.reward-quest').textContent = `「${q.title}」`;
  if (r.item) {
    ov.querySelector('.reward-item-img').src = ITEM_IMG(r.item.id);
    ov.querySelector('.reward-item-name').textContent = `品「${r.item.name}」を受け取った`;
    ov.querySelector('.reward-item-desc').textContent = r.item.desc;
  }
  ov.querySelector('.reward-lines').textContent = lines.join('\n');
  if (r.title) ov.querySelector('.reward-title').textContent = `称号「${r.title}」を得た`;
  if (r.perk) ov.querySelector('.reward-perk').textContent = `特典の券「${r.perk.title}」── 品の棚から使えます`;
  const close = () => ov.remove();
  ov.querySelector('.reward-ok').addEventListener('click', close);
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  document.body.appendChild(ov);
  requestAnimationFrame(() => ov.classList.add('show'));
}

/* ---------- 品の棚 ---------- */
function _shopRenderShelf(list, d) {
  const shelf = d.shelf || [];
  const perks = shelf.filter((x) => x.perk);
  if (perks.length) {
    const h = document.createElement('div');
    h.className = 'shop-section';
    h.textContent = '特典の券';
    list.appendChild(h);
    for (const x of perks) list.appendChild(_perkTicket(x));
  }
  const items = shelf.filter((x) => x.item);
  const total = (d.quests || []).filter((q) => q.rewards.item).length;
  const h = document.createElement('div');
  h.className = 'shop-section';
  h.textContent = `物語の品　${items.length} 品`;
  list.appendChild(h);
  if (!items.length) {
    const e = document.createElement('div');
    e.className = 'shop-empty';
    e.textContent = '依頼を果たすと、ここに品が並ぶよ。';
    list.appendChild(e);
    return;
  }
  const grid = document.createElement('div');
  grid.className = 'shelf-grid';
  for (const x of items) {
    const c = document.createElement('button');
    c.type = 'button';
    c.className = 'shelf-item';
    c.innerHTML = '<img alt=""><span></span>';
    c.querySelector('img').src = ITEM_IMG(x.item.id);
    c.querySelector('span').textContent = x.item.name;
    c.addEventListener('click', () => _showItemDetail(x));
    grid.appendChild(c);
  }
  // まだ手に入れていない品は伏せて並べる（依頼帳に見えている依頼の分だけ）
  for (let i = items.length; i < total; i++) {
    const c = document.createElement('div');
    c.className = 'shelf-item locked';
    c.innerHTML = '<div class="shelf-glyph">？</div><span>？？？</span>';
    grid.appendChild(c);
  }
  list.appendChild(grid);
}

function _showItemDetail(x) {
  const ov = document.createElement('div');
  ov.className = 'reward-overlay';
  ov.innerHTML = `
    <div class="reward-card">
      <img class="reward-item-img" alt="">
      <div class="reward-item-name"></div>
      <div class="reward-item-desc"></div>
      <div class="reward-quest small"></div>
      <button type="button" class="quest-btn reward-ok">閉 じ る</button>
    </div>`;
  ov.querySelector('.reward-item-img').src = ITEM_IMG(x.item.id);
  ov.querySelector('.reward-item-name').textContent = x.item.name;
  ov.querySelector('.reward-item-desc').textContent = x.item.desc;
  ov.querySelector('.reward-quest').textContent = `依頼「${x.quest_title}」で受け取った`;
  const close = () => ov.remove();
  ov.querySelector('.reward-ok').addEventListener('click', close);
  ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
  document.body.appendChild(ov);
  requestAnimationFrame(() => ov.classList.add('show'));
}

function _perkTicket(x) {
  const t = document.createElement('div');
  t.className = 'perk-ticket' + (x.perk_used_at ? ' used' : '');
  t.innerHTML = `
    <div class="perk-title"></div>
    <div class="perk-where"></div>
    <div class="perk-detail"></div>
    <div class="perk-foot"></div>`;
  t.querySelector('.perk-title').textContent = x.perk.title;
  t.querySelector('.perk-where').textContent = `使える場所：${x.perk.where}`;
  t.querySelector('.perk-detail').textContent = x.perk.detail;
  const foot = t.querySelector('.perk-foot');
  if (x.perk_used_at) {
    const dt = new Date(x.perk_used_at);
    foot.textContent = `使用済み　${dt.getMonth() + 1}/${dt.getDate()} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
  } else {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'quest-btn ready';
    b.textContent = 'お店の方が押してください（使用済みにする）';
    b.addEventListener('click', () => _usePerk(x));
    foot.appendChild(b);
  }
  return t;
}

async function _usePerk(x) {
  if (_shop.busy) return;
  if (!confirm(`「${x.perk.title}」を使用済みにします。\nお店の方が確認してから押してください。\n（取り消せません）`)) return;
  _shop.busy = true;
  const res = await apiPost('/quests/perk', { deviceId: DEVICE_ID, quest_id: x.quest_id });
  _shop.busy = false;
  showToast(res.ok ? `「${x.perk.title}」を使用済みにしました` : 'この券は使えませんでした');
  await _shopFetch(); _shopRender();
}

/* ---------- 称号 ---------- */
function _shopRenderTitles(list, d) {
  const titles = d.titles || [];
  const h = document.createElement('div');
  h.className = 'shop-section';
  h.textContent = `得た称号　${titles.length}`;
  list.appendChild(h);
  if (!titles.length) {
    const e = document.createElement('div');
    e.className = 'shop-empty';
    e.textContent = '称号の付く依頼を果たすと、ここで名乗れるようになるよ。';
    list.appendChild(e);
    return;
  }
  const note = document.createElement('div');
  note.className = 'quest-hint';
  note.textContent = '選んだ称号は、地図の上と依頼帳に出る。';
  list.appendChild(note);
  for (const t of titles) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'title-row' + (t === d.title ? ' current' : '');
    b.textContent = `「${t}」`;
    if (t === d.title) b.insertAdjacentHTML('beforeend', '<span>名乗り中</span>');
    b.addEventListener('click', () => _setTitle(t === d.title ? '' : t));
    list.appendChild(b);
  }
}

async function _setTitle(title) {
  if (_shop.busy) return;
  _shop.busy = true;
  const res = await apiPut('/player/title', { deviceId: DEVICE_ID, title });
  _shop.busy = false;
  if (!res.ok) { showToast('称号を変えられなかった'); return; }
  showToast(title ? `「${title}」を名乗ることにした` : '称号を外した');
  if (typeof refreshTitleHUD === 'function') refreshTitleHUD(title);
  await _shopFetch(); _shopRender();
}

/** 地図の「妖怪屋」ボタンに、報告できる・受けられる依頼があるかを印で出す */
function _updateShopBadge() {
  const btn = document.getElementById('btn-yokaiya');
  if (!btn || !_shop.data) return;
  const qs = _shop.data.quests || [];
  const daily = _shop.data.daily;
  const ready = qs.some((q) => q.state === 'ready')
    || !!daily?.tasks?.some((t) => t.state === 'ready') || daily?.bonus?.state === 'ready';
  const avail = qs.some((q) => q.state === 'available');
  btn.dataset.badge = ready ? '報' : (avail ? '依' : '');
  btn.classList.toggle('has-badge', ready || avail);
  btn.classList.toggle('badge-ready', ready);
}

/** 封印・契約で依頼が進んだとき（app.js の封印処理から呼ばれる） */
async function onQuestsAdvanced(questIds) {
  const before = new Map((_shop.data?.quests || []).map((q) => [q.id, q.state]));
  const data = await _shopFetch();
  if (!data) return;
  for (const id of questIds) {
    const q = data.quests.find((x) => x.id === id);
    if (!q) continue;
    if (q.state === 'ready' && before.get(id) !== 'ready') {
      showToast(`依頼「${q.title}」の目標を果たした\n妖怪屋へ報告に戻ろう`, 3500);
    } else if (q.state === 'active') {
      const o = q.objectives[0];
      showToast(`依頼「${q.title}」 ${o.current}/${o.count}`, 2200);
    }
  }
}

/** ロールが決まったとき・起動時に呼ばれる。初めてなら出会いの場面から始める */
function storyOnRoleReady() {
  _shopFetch();
  if (_storySeen().has('prologue_meet')) return;
  setTimeout(() => playScene('prologue_meet', () => openShop()), 400);
}
