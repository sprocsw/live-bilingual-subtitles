// TinyASR 的语言包清单：哪个文件管哪几种语言、多大、校验值。听写进程（asr-worker.js）、离屏页面、设置页共用
// 文件都是数据，不是代码；用到哪种语言才下哪一个，下完核对 SHA-256，对得上才用。来源版本固定，不会自己变
(() => {
  const HF = 'TelegramMessenger/TinyASR/resolve/0b8ad96c026b90e3d47e20fa2b3d7b0c87a68239/models/';
  const F = (globalThis.TINY = {
    CACHE: 'tinyasr',
    // 按顺序试；校验值对不上的不收，所以用镜像也放心
    SOURCES: ['https://huggingface.co/' + HF, 'https://raw.githubusercontent.com/dkaraush/tinyasr/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models/', 'https://hf-mirror.com/' + HF],
    // 不分语言、每次都要的两个：判断有没有人说话、是哪种语言
    BASE: {
      'silero_vad.onnx': { size: 1936861, sha: '4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13' },
      'tinylid.bin': { size: 3877996, sha: '40237963d6012b31ac8a62a3efe887f0a1a1a07ed6dd99bf0b3e48b739029876' },
    },
    PACKS: {
      'en-ru-uk.tzf': { langs: ['en', 'ru', 'uk'], size: 33400935, sha: '5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53' },
      'zh.tzf': { langs: ['zh-Hans', 'zh-Hant'], size: 37248428, sha: '533cd1ccf30fc6f4e0308dfa81f80f0323bacc51a927c1850a24e7a8e176bb59' },
      'ja.tzf': { langs: ['ja'], size: 38764152, sha: 'a45ae9ceefd835f445129186d305162ee40a2c7603b2c8bd762e4a51cbb303d7' },
      'ko.tzf': { langs: ['ko'], size: 37771646, sha: '90628502ceb88b0d06f7d47a0d01f2a2c5be7ff5df940050c8a58837396a24f0' },
      'en-es-it-pt.tzf': { langs: ['es', 'it', 'pt'], size: 32201841, sha: '7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20' },
      'fr-de.tzf': { langs: ['fr', 'de'], size: 32274593, sha: 'bad824503ae2250abab9004e36e863746e540209e01200a2294314e185a6b226' },
      'ar.tzf': { langs: ['ar'], size: 31288180, sha: 'ab77dcb6a17fd2b4b0d0ecf1534f6b1147ab28dbabcd6e5a4c4340bdd5eeb4e3' },
      'hi-mr-ur.tzf': { langs: ['hi', 'mr', 'ur'], size: 31845582, sha: 'e3e961db0dfb0fc7508b70015280a1e7aae97d5a458840ca08b7d475e59a94ed' },
      'id-ms.tzf': { langs: ['id', 'ms'], size: 31307736, sha: '5f4dc3a9a59b4ffbac3dfcef3cbd487c1859cb3967f38c1400e7a85230ae7eac' },
      'tr-az.tzf': { langs: ['tr', 'az'], size: 31313496, sha: '8c24de3262e4615cb0734a32be7ebf9e48eaddf60d9a9bfd4f95d16bb0691a78' },
      'vi.tzf': { langs: ['vi'], size: 36794068, sha: '57435cb0ccc03aabd571b15fe550dcb5474f7abc75d4e7f541aaa7d5cf6d25fe' },
      'th-lo.tzf': { langs: ['th', 'lo'], size: 36804870, sha: '0293cfe94a3a344c308365e348570427d6436f7bcc737da961d69eedc4c2b7d8' },
      'pl-cs-sk.tzf': { langs: ['pl', 'cs', 'sk'], size: 31813763, sha: '66ecf9a7b787e9dc77e8b1eb56357e38f309101ea8c531825b34961f8da891fd' },
      'nl-sv-no-da-is-af.tzf': { langs: ['nl', 'sv', 'no-Bokmål', 'da', 'is', 'af'], size: 38278216, sha: 'f3953e13b986071c11fc333ae6d9ca973fc0a67e9364fb5203e4ac7082e8d234' },
      'bg-sr-hr-bs-sl-mk.tzf': { langs: ['bg', 'sr', 'hr', 'bs', 'sl', 'mk'], size: 36792910, sha: '5a0818f88129b4ca15a6e5684901329a056661d9b8b8025d69ac8bb242d9d189' },
      'ro-sq.tzf': { langs: ['ro', 'sq'], size: 36809390, sha: '3ded1e7a2330cf38ebabbf1521d90f91ab6f3c32fbf01be009910fc190546d91' },
      'el.tzf': { langs: ['el'], size: 35845004, sha: 'd3f8672c1908d2bcc34c92ee33b32ea89deea0c0e94559b923d5b4a7f3cc2361' },
      'hu-fi-et.tzf': { langs: ['hu', 'fi', 'et'], size: 37774766, sha: '1a9748a89206e1dd0d34111d36e9c26e6ce81118da9258287601adcaaebca353' },
      'he.tzf': { langs: ['he'], size: 37799563, sha: 'dcda824d137c690816796803af6dfccaab82beb3a1d9387e446803b12aa2d365' },
      'fa.tzf': { langs: ['fa'], size: 35815690, sha: '88dce8f9af55e337f325834222808017fe5764a35e5a8ac52375b4779808e71f' },
      'yue.tzf': { langs: ['yue'], size: 39728127, sha: '8e7cce5aed5c546930259bb7f0eb5073b72194c2a403775b5b30e00c32fec29e' },
      'uz.tzf': { langs: ['uz-Latn'], size: 34192838, sha: '28593eb4d94907077162a508c3953913e25ee1ae7e1c49888812e86e4a955546' },
      'kk-ky.tzf': { langs: ['kk', 'ky'], size: 37766858, sha: '9af0bc3bb49824d7c5e02a9f81118b19d5d8984af75479a8ab18e8e0ccc7bd12' },
      'ka-hy.tzf': { langs: ['ka', 'hy'], size: 36813389, sha: '28977ea8f4dae34968e1bc8f717dc8c34773fdbad97e5991c4fa369e22e5d73b' },
      'lt-lv.tzf': { langs: ['lt', 'lv'], size: 36807639, sha: '908d833e27a77289c20ff114b9567e45836d33eb7b79af037df649906b7d6991' },
      'be.tzf': { langs: ['be'], size: 36771925, sha: '550c75a2e67f7d9a8f9a294a30d174ea3d4e6823035ce7905581f034c406f744' },
      'mn.tzf': { langs: ['mn'], size: 36715471, sha: '4ad0c074a4996f2e7de27a96504b5967fb53dc218b1c701c7c7b34d87f50f295' },
      'tg.tzf': { langs: ['tg'], size: 36742394, sha: '362f72d70df36b7c7dfeb78b440165d2c3035468dcb39eed0997aa371ebe2f69' },
      'tk.tzf': { langs: ['tk'], size: 36778359, sha: '17c8a03f92f6a80f3d20536fea81b685b8fe801f7b2226c767cf0f27fb27c967' },
      'tt-ba.tzf': { langs: ['tt', 'ba'], size: 37754681, sha: '3417ec872ce7cd9fff0935534a01d788d05b66d5c3e1b6c84f2b46d020442052' },
      'ku.tzf': { langs: ['ku-Kurmanji', 'ku-Sorani'], size: 36787158, sha: '142e1985f19571e75761fecd7d40d27d67f6c21090e4245cdebbb28205b08ae8' },
      'am.tzf': { langs: ['am'], size: 36730123, sha: '51a75b6df8bdc1b1d220015c5a9849499dfe63b8e1c59b7e9d4fa5777f6bb827' },
      'bn.tzf': { langs: ['bn'], size: 35834382, sha: 'acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791' },
      'gu-bn-pa-si-or-as.tzf': { langs: ['gu', 'pa', 'si', 'or', 'as'], size: 38290793, sha: '5199fb8981ed019731d7baa1b078043607814b9c10ee76f0ef741a4583d9c83d' },
      'ta-te-kn-ml.tzf': { langs: ['ta', 'te', 'kn', 'ml'], size: 38749394, sha: '650a602c38c3472f0edc7aed79419fa059dc1b8887dc2e49e2333503add04853' },
      'en-km.tzf': { langs: ['km'], size: 30127841, sha: '3c967ecf85208ef859f8610084df306b844f01a82f072aeda1413f960774d590' },
      'my.tzf': { langs: ['my'], size: 35838550, sha: 'd0deec7b8c745e5f66424c3b98e745d300b0c5f881372a040216dfcbdffda7ce' },
    },
  });
  F.fileOf = (lang) => Object.keys(F.PACKS).find((f) => F.PACKS[f].langs.includes(lang));
  F.meta = (file) => F.BASE[file] || F.PACKS[file];
  F.LANGS = Object.values(F.PACKS).flatMap((p) => p.langs);
  F.key = (file) => F.SOURCES[0] + file + '.gz'; // 存在 Cache Storage 里的名字
})();
