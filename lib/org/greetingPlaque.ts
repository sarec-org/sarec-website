/**
 * 祝福模板底图自带的"牌匾"（底部那块纯色名字框）位置（像素，按 1080×1620 大图）。指令 169：落款字写在牌匾里，大照片版人像不能压牌匾。
 * 2026-12-25 量了上架的 171 张：先在 y≥1150 找中心带颜色均匀的连续行段（高 40–220，越均匀越优先），
 * 再从中心往左右/上下走到填充色的内边缘，最后外扩到金边上——跟东哥样本（元旦祝福新排版_1225/排版源码.py 里的 B）同一口径：
 * 框压在金边线上（比纯内填充大 4–12px），不是金边外沿。拿东哥量的 6 张元旦模板对过，误差 ≤2px（newyear-5 上边差 5px）。
 * 带燕尾的飘带形牌匾（halloween-4、july4-2、wedding-3）只量中间矩形部分，不含两头燕尾。
 * tone：填充色亮度 < 0.5 记 'dark'（字用浅金 #f8dc98），否则 'light'（字用深蓝 #14213d）。
 * 人工改过：greet-halloween-1 亮橙色填充亮度 0.484，按规则算 dark，但金字压橙色看不清，改成 light（深蓝字）。
 * 新上架的模板没量过：不在 PLAQUE 里就当没有牌匾处理。
 */
export type Plaque = { cat: string; x0: number; x1: number; y0: number; y1: number; tone: 'dark' | 'light' };

/** 模板 id → 类别（tpls.txt 里 URL 路径那一段，例如 'greet_birthday'），171 张全有，NO_PLAQUE 的也在 */
export const CAT_OF: Record<string, string> = {
  '0011b56e-81bd-4beb-b94f-df94813d88dc': 'greet_memorial_day', // memorial-day-3
  '00866e3b-d1e8-4952-8a46-a83a9628979c': 'greet_lantern', // lantern-3
  '0317ad63-9a1d-4c17-9754-055cebdb1722': 'greet_opening', // opening-3
  '038ed512-13c7-4599-8b55-4ec1e7bf6c64': 'greet_qixi', // qixi-1
  '03d6b9eb-13df-4df2-b521-c3661a390144': 'greet_springfest', // springfest-4
  '05d8b1fa-3537-4c32-960c-19e6c1ee3482': 'greet_mid_autumn', // mid-autumn-4
  '099dd71b-9a44-40d7-9fc8-003ad71fe610': 'greet_qixi', // qixi-6
  '0a5d0b46-001e-4ecc-8bd2-910a16da81e0': 'greet_birthday', // birthday-4
  '0a8d6c95-9ee2-47a1-a6b6-dfca9cd9438b': 'greet_valentines', // valentines-6
  '0ba383a9-cc12-4df9-96c4-d1bc212e937e': 'greet_memorial_day', // memorial-day-1
  '0e27075f-2468-4fb0-9de8-b2426e257c6c': 'greet_prenewyear', // prenewyear-1
  '0ec4d03f-a2b2-4096-a829-6692942a5deb': 'greet_labor_day', // labor-day-4
  '13772f99-23e4-40d2-9e0e-dc48fdf83be8': 'greet_birthday', // birthday-3
  '14e6ba6d-e934-421c-b083-15cd1925ed8e': 'greet_thanks', // thanks-5
  '15bbb76b-e401-44a8-b05b-b994d3654fff': 'greet_double_ninth', // double-ninth-3
  '15f2b4c8-4375-4de4-b44e-78ea7f039ac5': 'greet_springfest', // springfest-2
  '188ae9e3-4d52-44bc-bcbc-10ebc3912329': 'greet_womens_day', // womens-day-3
  '1a8a383c-a502-42d9-b68c-8298237b46e2': 'greet_morning', // morning-4
  '1afc269a-950f-431c-bf5e-54e85d1aab2c': 'greet_christmas', // christmas-5
  '1b4f9f0e-941d-43dc-9290-3908a681c39e': 'greet_winter_solstice', // winter-solstice-4
  '1ea770cd-c640-4ea3-ad1e-37ab09d7823c': 'greet_housewarming', // housewarming-6
  '1fbd8bf7-36c3-490a-a175-c7fb80b9a257': 'greet_memorial_day', // memorial-day-2
  '20427502-28b8-421b-9045-bfeda9703a4e': 'greet_st_patricks', // st-patricks-3
  '21411fca-2741-46ce-8c27-8e2a4a309223': 'greet_mid_autumn', // mid-autumn-1
  '2a012287-ebf9-48d1-be91-0e217c122c2a': 'greet_easter', // easter-1
  '2a6d6be0-3f9b-4a9c-a43b-8a7b759a4c7e': 'greet_valentines', // valentines-5
  '2b9dbdd6-074e-43e3-8e28-0667c7ee7d71': 'greet_prenewyear', // prenewyear-5
  '2c00a76b-a0d2-46ea-865a-e36ae8c3527f': 'greet_opening', // opening-2
  '2ee3b455-5ce8-4b18-acdd-861acb60e139': 'greet_christmas', // christmas-3
  '3083f210-7a47-4f74-8c15-6fec310fd2df': 'greet_labor_day', // labor-day-1
  '30c8d136-a14e-45da-9b7f-21e1e1b46b8d': 'greet_fathers_day', // fathers-day-6
  '32095502-bfb8-4652-a5da-704bef200ad6': 'greet_double_ninth', // double-ninth-4
  '33a0ac2b-3d75-4453-93e0-3ff120b8a021': 'greet_morning', // morning-2
  '34a44a14-c929-446b-99ad-cd66d7f4c3c6': 'greet_labor_day', // labor-day-2
  '36378ede-9047-40df-874e-5543c137b12a': 'greet_wedding', // wedding-4
  '3783f682-f136-4afa-baab-ce420bdadd83': 'greet_womens_day', // womens-day-1
  '39a61f23-1656-410b-b1cd-74486577054a': 'greet_thanks', // thanks-6
  '3be50871-db67-41af-a200-00a35ff30dff': 'greet_july4', // july4-2
  '3c68fba6-1b68-43e1-ad1b-a62489b906c6': 'greet_mid_autumn', // mid-autumn-6
  '3fa1538f-dc2f-4d8a-99f4-bcbbf917c770': 'greet_july4', // july4-3
  '40a4ae26-d929-407c-9d75-52390d8015cb': 'greet_dragon_boat', // dragon-boat-5
  '4100bb70-a214-4eb4-b940-4647393c0e94': 'greet_lantern', // lantern-5
  '411676b4-9c78-4671-b3ca-a2a00edcb40f': 'greet_christmas', // christmas-1
  '47d2d71c-ad35-44a8-8909-5d5414d13e6d': 'greet_childrens_day', // childrens-day-6
  '485f279b-6579-4dc6-83f5-1add10a58530': 'greet_veterans_day', // veterans-day-4
  '4dbe9526-1545-42a5-bfed-a3cf4bb9c315': 'greet_dragon_boat', // dragon-boat-1
  '5008f192-2b78-4f4d-970b-38d69120f28c': 'greet_july4', // july4-5
  '52117346-9fa4-4fed-84b9-6a1ab386aea9': 'greet_dragon_boat', // dragon-boat-6
  '52e68ce1-94db-4cd3-95de-1acdf2f6894e': 'greet_thanks', // thanks-2
  '530bf5d1-5d3d-4c34-8e0e-f6924a8a094a': 'greet_veterans_day', // veterans-day-1
  '5391d681-4045-401d-9f1f-fc1f80f716b1': 'greet_morning', // morning-1
  '5411dfed-47e7-457e-b3fa-21930663b997': 'greet_prenewyear', // prenewyear-6
  '54e2398f-0761-49d1-a1ba-d23ec1cf2367': 'greet_newyear', // newyear-2
  '55a7be5e-3e6a-4b15-a3f6-ee85b549c0c3': 'greet_thanks', // thanks-4
  '561587bd-c0c6-48fe-8777-62b8c76d7d94': 'greet_winter_solstice', // winter-solstice-2
  '59721af8-958c-4788-9ad3-5e8a04e3c9e0': 'greet_memorial_day', // memorial-day-4
  '598e977b-9ffe-4d89-bd45-3f4eb38a94f2': 'greet_opening', // opening-6
  '5a5366b3-535f-4511-95d0-7034434cd250': 'greet_qixi', // qixi-2
  '5b60c9b1-d2a9-413b-9090-d9f2059aab84': 'greet_valentines', // valentines-2
  '5c9cb517-0c41-45f2-86de-35236e6dc4e2': 'greet_halloween', // halloween-5
  '5d49de7f-e40e-432a-ac0f-8b625bf792a7': 'greet_double_ninth', // double-ninth-2
  '5e972586-ff6d-48ce-8765-ff803985a0a5': 'greet_memorial_day', // memorial-day-5
  '5f7d02df-5fa1-408d-b04e-478d3cfcde7b': 'greet_christmas', // christmas-6
  '60956ff3-a502-4b1c-bab8-872346d390b5': 'greet_womens_day', // womens-day-6
  '6524ddcf-13d9-4f71-a157-881084b0c655': 'greet_childrens_day', // childrens-day-1
  '6683037c-1f66-455f-8f1f-d8208fbac05b': 'greet_wedding', // wedding-3
  '66cb46ee-c964-4c0c-8343-faec9aa7621d': 'greet_qixi', // qixi-3
  '676098da-24af-40bf-98cf-aa4cec3cd1b6': 'greet_valentines', // valentines-1
  '6b8044c8-6f73-4941-b4f0-4c9af7e5ba4f': 'greet_qixi', // qixi-4
  '6be71345-e20e-4127-bf20-7f0f3c3c79b2': 'greet_lantern', // lantern-6
  '6c4ee1d5-27c4-4d81-8b9c-223810335c36': 'greet_opening', // opening-4
  '6cf5ab02-f97e-4101-a9f5-85f617e005de': 'greet_springfest', // springfest-5
  '6f058a36-7806-4e69-9c5f-a014d8966f0a': 'greet_double_ninth', // double-ninth-5
  '6fa872e3-a427-41bc-9490-174873243358': 'greet_veterans_day', // veterans-day-5
  '70b1cb87-16bd-48b0-b81b-d8665b558ab5': 'greet_lantern', // lantern-1
  '70cd6909-7a94-431f-92f6-6e4f34f9ff5d': 'greet_prenewyear', // prenewyear-3
  '73a9135e-4682-4597-9a0b-41da40e10a68': 'greet_newyear', // newyear-1
  '747371e2-74ce-45e6-be04-45d6691807ea': 'greet_thanks', // thanks-1
  '76067355-7663-4c87-84e4-61beceee80f2': 'greet_double_ninth', // double-ninth-6
  '768f68b0-c449-4261-a747-5bd15b3695e1': 'greet_childrens_day', // childrens-day-3
  '78fd788f-5eb5-472a-adc7-1133bb3ff24d': 'greet_mid_autumn', // mid-autumn-2
  '7a274d78-9237-4abe-8e9c-bf61c1351ffb': 'greet_springfest', // springfest-6
  '7a96d4e7-0d0f-4db7-847a-692abdced1c3': 'greet_thanksgiving', // thanksgiving-3
  '7b079197-c95e-4256-b600-1d79f9cee818': 'greet_mothers_day', // mothers-day-4
  '7b1b6eb1-3bc3-4949-83c6-cc2dc39de8a9': 'greet_st_patricks', // st-patricks-5
  '7dab32b5-6d29-4640-928b-3aef45dd79b3': 'greet_easter', // easter-6
  '801f0de5-e29a-4e12-83e3-4673547e32ed': 'greet_qixi', // qixi-5
  '814b1029-891d-4ad9-b0d4-35f01dbbbcae': 'greet_memorial_day', // memorial-day-6
  '82920dd6-2a7f-4a16-a878-be2e0a330a09': 'greet_valentines', // valentines-4
  '82b59914-bf4f-48f3-8878-2fe52aeb9a76': 'greet_housewarming', // housewarming-1
  '89e3c8ca-0f81-4500-844f-0cdb92c67702': 'greet_halloween', // halloween-6
  '8d5c7341-17f8-4361-a29f-d4904c69b496': 'greet_easter', // easter-3
  '8dd1b716-0204-407a-bf88-b5af45c4fb0b': 'greet_st_patricks', // st-patricks-2
  '8ed388f7-11b5-4901-90e8-b14fa24a8eb6': 'greet_veterans_day', // veterans-day-3
  '8ee60aa7-3bd5-4870-82a0-ec0837293a62': 'greet_birthday', // birthday-5
  '90d1e513-19ff-4364-b61a-b36577ea7bbb': 'greet_halloween', // halloween-1
  '939986c8-68c9-438f-824f-d2de1129619c': 'greet_july4', // july4-1
  '96917905-e683-4eea-b98f-5d3e2f9b1def': 'greet_morning', // morning-3
  '96d50413-b9f4-4312-994e-51dfe9193993': 'greet_prenewyear', // prenewyear-2
  '96d9aca2-219e-4445-8300-1b039dda0f0a': 'greet_housewarming', // housewarming-5
  '9b093496-554b-4400-b503-4cd33c9a644a': 'greet_opening', // opening-1
  '9b742be7-cf5b-45a8-a52c-c5f55cfbb0b8': 'greet_thanksgiving', // thanksgiving-2
  '9bd22bec-d6ab-4dc2-bfce-cf29e33fa8f3': 'greet_july4', // july4-6
  '9e56bf1a-5c73-459a-9db2-b8f101fd965e': 'greet_lantern', // lantern-4
  '9e580743-dff1-4d6f-b15c-ada2756c87b5': 'greet_womens_day', // womens-day-2
  '9e8a69fd-a256-4ded-9983-085db90a0528': 'greet_christmas', // christmas-2
  'a2081998-0c7e-4735-9768-8d0b26e9ec40': 'greet_st_patricks', // st-patricks-4
  'a233385b-35c8-457a-a425-71d7606442ba': 'greet_fathers_day', // fathers-day-3
  'a28db072-61de-456b-b1fe-17a48e2186a4': 'greet_childrens_day', // childrens-day-4
  'a7c8fb98-09ec-447b-9e8f-066928deb8fe': 'greet_double_ninth', // double-ninth-1
  'aa58f4da-5487-48b1-b5a2-ce13bc70ff75': 'greet_birthday', // birthday-6
  'aad856eb-ad1b-4328-b90f-a654d801424b': 'greet_winter_solstice', // winter-solstice-6
  'ab5d79ea-70b2-4089-9a56-04c2ee57a375': 'greet_womens_day', // womens-day-5
  'ac6a011e-5a9a-4af0-982f-31d522c09313': 'greet_thanksgiving', // thanksgiving-1
  'acacf402-a52b-418a-a76e-a53b33aeb930': 'greet_newyear', // newyear-5
  'ad89e509-b81d-4e23-887e-12bd2b590b07': 'greet_housewarming', // housewarming-3
  'ade33d42-7575-4cc2-b488-5ae8c1c2bf16': 'greet_winter_solstice', // winter-solstice-1
  'ae4d3727-97fd-43c3-adc7-aec349e942e1': 'greet_housewarming', // housewarming-2
  'b032fcc2-ff04-4098-b27f-2cff55c8c682': 'greet_mothers_day', // mothers-day-1
  'b1817e78-55f4-4ea9-803b-cce0e5d47d88': 'greet_birthday', // birthday-2
  'b199e6a7-2b4e-42af-998b-98e4844089a0': 'greet_july4', // july4-4
  'b30afaea-1b90-4b23-a22a-b2328d693304': 'greet_fathers_day', // fathers-day-4
  'b3a0ddfb-424c-4cd5-9ca0-e9999a3363b6': 'greet_fathers_day', // fathers-day-2
  'b533ec0a-04e5-43da-8d77-67982de9f86d': 'greet_easter', // easter-2
  'b555f02c-34d6-4f1f-89ae-eeab4a09bb0d': 'greet_labor_day', // labor-day-3
  'b8126e72-989e-4164-a94b-e9ec62edfdfc': 'greet_wedding', // wedding-1
  'b8289c1c-f49b-462d-9e35-fe8bcb6f2f55': 'greet_halloween', // halloween-2
  'b879fa1b-d418-4529-9898-51f67e113fb7': 'greet_mid_autumn', // mid-autumn-5
  'ba4ce5bd-0693-49a6-bcd1-d8b5ae0dfc54': 'greet_mothers_day', // mothers-day-2
  'baa8ef77-22f2-40d3-9eba-cf5a3d1319a4': 'greet_fathers_day', // fathers-day-1
  'bc44100e-bf45-4b31-91c5-3724d925d0d2': 'greet_thanks', // thanks-3
  'bcde31e4-3081-4f87-b69d-ce8c35974f42': 'greet_opening', // opening-5
  'bda8cc05-1fba-4675-b8f4-77e403954ef3': 'greet_childrens_day', // childrens-day-2
  'c103f367-2d8f-4056-ac02-ce22be82db0c': 'greet_newyear', // newyear-4
  'c4a10026-f043-4303-bcf3-2d7bb22acba4': 'greet_wedding', // wedding-6
  'c71b522d-8712-48e9-9fb7-54d79176f595': 'greet_morning', // morning-6
  'c8520623-6398-479c-bfbf-95eb355dd3ce': 'greet_womens_day', // womens-day-4
  'c8f8a3dc-7614-4e1a-9be8-92081a0719f9': 'greet_springfest', // springfest-3
  'ca01ea07-f37d-4798-b509-4adaac0a8d49': 'greet_prenewyear', // prenewyear-4
  'ca520962-662f-408b-84b7-4f7b6e611fa4': 'greet_halloween', // halloween-4
  'cc1605e0-9945-466a-9258-cb8a71a6e90f': 'greet_wedding', // wedding-2
  'cce434bc-ea2f-4798-9b13-1e84a4c9f2f9': 'greet_housewarming', // housewarming-4
  'cf85c419-a322-4d08-a654-507f94504468': 'greet_veterans_day', // veterans-day-6
  'd322cc3b-79c4-4519-ba3f-9ab9f457ccdd': 'greet_winter_solstice', // winter-solstice-5
  'd5acc36b-ec6f-42a9-a7a0-5b8f24e79007': 'greet_easter', // easter-4
  'd635a8c5-8d74-4eae-9e63-5efd6541c9f6': 'greet_easter', // easter-5
  'd8268d43-2c2e-45d8-9554-9bf42c814c75': 'greet_newyear', // newyear-6
  'd941f2bb-9a33-4aa3-b0ab-47a836d5aa9e': 'greet_mothers_day', // mothers-day-5
  'da46537c-b60a-4f16-9040-62d2c9814ceb': 'greet_winter_solstice', // winter-solstice-3
  'ddcc1d84-6e21-4d55-b256-64e57b9cb774': 'greet_christmas', // christmas-4
  'de00be92-00d1-48f5-8f8e-703329017756': 'greet_labor_day', // labor-day-5
  'dfcbab4a-eb43-44e2-9542-6a109a1aa7a1': 'greet_fathers_day', // fathers-day-5
  'e02ee7eb-92b3-44b7-97c1-1d8829c81f9b': 'greet_st_patricks', // st-patricks-6
  'e069fc4b-6ab0-4eb2-bf06-680a2d8e3567': 'greet_mothers_day', // mothers-day-6
  'e0e59215-83f4-4a4a-a783-6852369592dc': 'greet_newyear', // newyear-3
  'e1522515-df73-4f74-b0f2-3d5157a3c881': 'greet_springfest', // springfest-1
  'e34119c3-f7fe-46d3-9169-9c697b81154c': 'greet_dragon_boat', // dragon-boat-4
  'e518c99a-a6c9-4b83-8b13-553df18273e9': 'greet_wedding', // wedding-5
  'e928c9e1-9986-434d-857a-e2447b2992f3': 'greet_veterans_day', // veterans-day-2
  'e93882e5-08c9-4bf5-afeb-8b6fe14a9490': 'greet_morning', // morning-5
  'e97305cc-7ad3-4196-8987-63ee18ec20ce': 'greet_dragon_boat', // dragon-boat-3
  'ec913305-4004-4d96-b918-2fa3eae2ed8a': 'greet_dragon_boat', // dragon-boat-2
  'ecf28c28-510c-43a0-af95-c2c960004b5e': 'greet_st_patricks', // st-patricks-1
  'efdb980d-31f5-408d-a73e-cab2975e660e': 'greet_lantern', // lantern-2
  'efebfdad-5fe1-457b-82ae-e4ac95110000': 'greet_birthday', // birthday-1
  'f1250a59-0aeb-4cf0-af91-9980342482f5': 'greet_childrens_day', // childrens-day-5
  'f170a0c9-0b7d-47a4-8f9f-112e68c3c4ca': 'greet_mid_autumn', // mid-autumn-3
  'f385ac77-463b-4e77-b18b-7bd0e7e6175a': 'greet_halloween', // halloween-3
  'fc7542f9-94e0-434f-9309-7b17d8e334bf': 'greet_labor_day', // labor-day-6
  'fde6fcd8-2b57-43fd-8e77-22c4a41003a3': 'greet_mothers_day', // mothers-day-3
  'ff4803cf-c6b8-4495-969a-29d0d8983b5e': 'greet_valentines', // valentines-3
};

export const PLAQUE: Record<string, Plaque> = {
  '0011b56e-81bd-4beb-b94f-df94813d88dc': { cat: 'greet_memorial_day', x0: 114, x1: 965, y0: 1369, y1: 1470, tone: 'dark' }, // memorial-day-3
  '00866e3b-d1e8-4952-8a46-a83a9628979c': { cat: 'greet_lantern', x0: 119, x1: 962, y0: 1304, y1: 1437, tone: 'dark' }, // lantern-3
  '0317ad63-9a1d-4c17-9754-055cebdb1722': { cat: 'greet_opening', x0: 118, x1: 964, y0: 1378, y1: 1504, tone: 'dark' }, // opening-3
  '038ed512-13c7-4599-8b55-4ec1e7bf6c64': { cat: 'greet_qixi', x0: 105, x1: 974, y0: 1334, y1: 1429, tone: 'dark' }, // qixi-1
  '03d6b9eb-13df-4df2-b521-c3661a390144': { cat: 'greet_springfest', x0: 102, x1: 978, y0: 1249, y1: 1381, tone: 'dark' }, // springfest-4
  '05d8b1fa-3537-4c32-960c-19e6c1ee3482': { cat: 'greet_mid_autumn', x0: 114, x1: 960, y0: 1285, y1: 1417, tone: 'dark' }, // mid-autumn-4
  '099dd71b-9a44-40d7-9fc8-003ad71fe610': { cat: 'greet_qixi', x0: 119, x1: 963, y0: 1368, y1: 1466, tone: 'dark' }, // qixi-6
  '0a5d0b46-001e-4ecc-8bd2-910a16da81e0': { cat: 'greet_birthday', x0: 123, x1: 956, y0: 1339, y1: 1461, tone: 'light' }, // birthday-4
  '0a8d6c95-9ee2-47a1-a6b6-dfca9cd9438b': { cat: 'greet_valentines', x0: 108, x1: 969, y0: 1323, y1: 1452, tone: 'light' }, // valentines-6
  '0ba383a9-cc12-4df9-96c4-d1bc212e937e': { cat: 'greet_memorial_day', x0: 115, x1: 965, y0: 1374, y1: 1485, tone: 'dark' }, // memorial-day-1
  '0e27075f-2468-4fb0-9de8-b2426e257c6c': { cat: 'greet_prenewyear', x0: 99, x1: 981, y0: 1336, y1: 1460, tone: 'dark' }, // prenewyear-1
  '0ec4d03f-a2b2-4096-a829-6692942a5deb': { cat: 'greet_labor_day', x0: 102, x1: 977, y0: 1343, y1: 1454, tone: 'dark' }, // labor-day-4
  '13772f99-23e4-40d2-9e0e-dc48fdf83be8': { cat: 'greet_birthday', x0: 94, x1: 984, y0: 1357, y1: 1491, tone: 'dark' }, // birthday-3
  '14e6ba6d-e934-421c-b083-15cd1925ed8e': { cat: 'greet_thanks', x0: 132, x1: 948, y0: 1342, y1: 1451, tone: 'light' }, // thanks-5
  '15bbb76b-e401-44a8-b05b-b994d3654fff': { cat: 'greet_double_ninth', x0: 72, x1: 1005, y0: 1271, y1: 1414, tone: 'dark' }, // double-ninth-3
  '15f2b4c8-4375-4de4-b44e-78ea7f039ac5': { cat: 'greet_springfest', x0: 117, x1: 961, y0: 1355, y1: 1458, tone: 'dark' }, // springfest-2
  '188ae9e3-4d52-44bc-bcbc-10ebc3912329': { cat: 'greet_womens_day', x0: 95, x1: 984, y0: 1427, y1: 1539, tone: 'light' }, // womens-day-3
  '1a8a383c-a502-42d9-b68c-8298237b46e2': { cat: 'greet_morning', x0: 117, x1: 965, y0: 1301, y1: 1424, tone: 'dark' }, // morning-4
  '1afc269a-950f-431c-bf5e-54e85d1aab2c': { cat: 'greet_christmas', x0: 148, x1: 933, y0: 1383, y1: 1472, tone: 'dark' }, // christmas-5
  '1b4f9f0e-941d-43dc-9290-3908a681c39e': { cat: 'greet_winter_solstice', x0: 119, x1: 962, y0: 1379, y1: 1482, tone: 'dark' }, // winter-solstice-4
  '1ea770cd-c640-4ea3-ad1e-37ab09d7823c': { cat: 'greet_housewarming', x0: 116, x1: 964, y0: 1379, y1: 1480, tone: 'dark' }, // housewarming-6
  '1fbd8bf7-36c3-490a-a175-c7fb80b9a257': { cat: 'greet_memorial_day', x0: 112, x1: 968, y0: 1360, y1: 1459, tone: 'dark' }, // memorial-day-2
  '20427502-28b8-421b-9045-bfeda9703a4e': { cat: 'greet_st_patricks', x0: 108, x1: 971, y0: 1371, y1: 1490, tone: 'dark' }, // st-patricks-3
  '21411fca-2741-46ce-8c27-8e2a4a309223': { cat: 'greet_mid_autumn', x0: 103, x1: 976, y0: 1365, y1: 1460, tone: 'dark' }, // mid-autumn-1
  '2a012287-ebf9-48d1-be91-0e217c122c2a': { cat: 'greet_easter', x0: 123, x1: 957, y0: 1326, y1: 1430, tone: 'light' }, // easter-1
  '2a6d6be0-3f9b-4a9c-a43b-8a7b759a4c7e': { cat: 'greet_valentines', x0: 130, x1: 948, y0: 1331, y1: 1426, tone: 'dark' }, // valentines-5
  '2b9dbdd6-074e-43e3-8e28-0667c7ee7d71': { cat: 'greet_prenewyear', x0: 105, x1: 975, y0: 1386, y1: 1500, tone: 'dark' }, // prenewyear-5
  '2c00a76b-a0d2-46ea-865a-e36ae8c3527f': { cat: 'greet_opening', x0: 110, x1: 976, y0: 1355, y1: 1488, tone: 'light' }, // opening-2
  '2ee3b455-5ce8-4b18-acdd-861acb60e139': { cat: 'greet_christmas', x0: 113, x1: 965, y0: 1352, y1: 1480, tone: 'light' }, // christmas-3
  '3083f210-7a47-4f74-8c15-6fec310fd2df': { cat: 'greet_labor_day', x0: 88, x1: 988, y0: 1418, y1: 1510, tone: 'dark' }, // labor-day-1
  '30c8d136-a14e-45da-9b7f-21e1e1b46b8d': { cat: 'greet_fathers_day', x0: 104, x1: 976, y0: 1369, y1: 1475, tone: 'light' }, // fathers-day-6
  '32095502-bfb8-4652-a5da-704bef200ad6': { cat: 'greet_double_ninth', x0: 138, x1: 942, y0: 1397, y1: 1487, tone: 'dark' }, // double-ninth-4
  '33a0ac2b-3d75-4453-93e0-3ff120b8a021': { cat: 'greet_morning', x0: 122, x1: 957, y0: 1374, y1: 1474, tone: 'light' }, // morning-2
  '34a44a14-c929-446b-99ad-cd66d7f4c3c6': { cat: 'greet_labor_day', x0: 109, x1: 972, y0: 1329, y1: 1442, tone: 'light' }, // labor-day-2
  '36378ede-9047-40df-874e-5543c137b12a': { cat: 'greet_wedding', x0: 114, x1: 965, y0: 1372, y1: 1482, tone: 'light' }, // wedding-4
  '3783f682-f136-4afa-baab-ce420bdadd83': { cat: 'greet_womens_day', x0: 123, x1: 956, y0: 1357, y1: 1472, tone: 'light' }, // womens-day-1
  '39a61f23-1656-410b-b1cd-74486577054a': { cat: 'greet_thanks', x0: 137, x1: 943, y0: 1370, y1: 1481, tone: 'light' }, // thanks-6
  '3be50871-db67-41af-a200-00a35ff30dff': { cat: 'greet_july4', x0: 122, x1: 959, y0: 1398, y1: 1514, tone: 'dark' }, // july4-2
  '3c68fba6-1b68-43e1-ad1b-a62489b906c6': { cat: 'greet_mid_autumn', x0: 135, x1: 945, y0: 1350, y1: 1467, tone: 'dark' }, // mid-autumn-6
  '3fa1538f-dc2f-4d8a-99f4-bcbbf917c770': { cat: 'greet_july4', x0: 106, x1: 973, y0: 1320, y1: 1445, tone: 'dark' }, // july4-3
  '40a4ae26-d929-407c-9d75-52390d8015cb': { cat: 'greet_dragon_boat', x0: 119, x1: 961, y0: 1367, y1: 1484, tone: 'dark' }, // dragon-boat-5
  '4100bb70-a214-4eb4-b940-4647393c0e94': { cat: 'greet_lantern', x0: 110, x1: 970, y0: 1311, y1: 1435, tone: 'dark' }, // lantern-5
  '411676b4-9c78-4671-b3ca-a2a00edcb40f': { cat: 'greet_christmas', x0: 120, x1: 960, y0: 1381, y1: 1488, tone: 'dark' }, // christmas-1
  '47d2d71c-ad35-44a8-8909-5d5414d13e6d': { cat: 'greet_childrens_day', x0: 93, x1: 987, y0: 1326, y1: 1458, tone: 'light' }, // childrens-day-6
  '485f279b-6579-4dc6-83f5-1add10a58530': { cat: 'greet_veterans_day', x0: 126, x1: 953, y0: 1345, y1: 1440, tone: 'dark' }, // veterans-day-4
  '4dbe9526-1545-42a5-bfed-a3cf4bb9c315': { cat: 'greet_dragon_boat', x0: 113, x1: 966, y0: 1337, y1: 1456, tone: 'dark' }, // dragon-boat-1
  '5008f192-2b78-4f4d-970b-38d69120f28c': { cat: 'greet_july4', x0: 107, x1: 972, y0: 1351, y1: 1460, tone: 'dark' }, // july4-5
  '52117346-9fa4-4fed-84b9-6a1ab386aea9': { cat: 'greet_dragon_boat', x0: 109, x1: 973, y0: 1385, y1: 1500, tone: 'dark' }, // dragon-boat-6
  '52e68ce1-94db-4cd3-95de-1acdf2f6894e': { cat: 'greet_thanks', x0: 129, x1: 947, y0: 1369, y1: 1472, tone: 'dark' }, // thanks-2
  '530bf5d1-5d3d-4c34-8e0e-f6924a8a094a': { cat: 'greet_veterans_day', x0: 113, x1: 967, y0: 1354, y1: 1453, tone: 'dark' }, // veterans-day-1
  '5391d681-4045-401d-9f1f-fc1f80f716b1': { cat: 'greet_morning', x0: 103, x1: 977, y0: 1400, y1: 1521, tone: 'light' }, // morning-1
  '5411dfed-47e7-457e-b3fa-21930663b997': { cat: 'greet_prenewyear', x0: 95, x1: 984, y0: 1348, y1: 1491, tone: 'light' }, // prenewyear-6
  '54e2398f-0761-49d1-a1ba-d23ec1cf2367': { cat: 'greet_newyear', x0: 130, x1: 950, y0: 1367, y1: 1471, tone: 'dark' }, // newyear-2
  '55a7be5e-3e6a-4b15-a3f6-ee85b549c0c3': { cat: 'greet_thanks', x0: 132, x1: 948, y0: 1367, y1: 1483, tone: 'light' }, // thanks-4
  '561587bd-c0c6-48fe-8777-62b8c76d7d94': { cat: 'greet_winter_solstice', x0: 106, x1: 972, y0: 1392, y1: 1497, tone: 'dark' }, // winter-solstice-2
  '59721af8-958c-4788-9ad3-5e8a04e3c9e0': { cat: 'greet_memorial_day', x0: 129, x1: 950, y0: 1381, y1: 1472, tone: 'dark' }, // memorial-day-4
  '598e977b-9ffe-4d89-bd45-3f4eb38a94f2': { cat: 'greet_opening', x0: 99, x1: 981, y0: 1327, y1: 1444, tone: 'dark' }, // opening-6
  '5a5366b3-535f-4511-95d0-7034434cd250': { cat: 'greet_qixi', x0: 85, x1: 995, y0: 1359, y1: 1460, tone: 'dark' }, // qixi-2
  '5b60c9b1-d2a9-413b-9090-d9f2059aab84': { cat: 'greet_valentines', x0: 110, x1: 966, y0: 1352, y1: 1465, tone: 'light' }, // valentines-2
  '5c9cb517-0c41-45f2-86de-35236e6dc4e2': { cat: 'greet_halloween', x0: 119, x1: 961, y0: 1338, y1: 1445, tone: 'dark' }, // halloween-5
  '5d49de7f-e40e-432a-ac0f-8b625bf792a7': { cat: 'greet_double_ninth', x0: 122, x1: 961, y0: 1371, y1: 1473, tone: 'light' }, // double-ninth-2
  '5e972586-ff6d-48ce-8765-ff803985a0a5': { cat: 'greet_memorial_day', x0: 102, x1: 978, y0: 1337, y1: 1434, tone: 'dark' }, // memorial-day-5
  '5f7d02df-5fa1-408d-b04e-478d3cfcde7b': { cat: 'greet_christmas', x0: 112, x1: 968, y0: 1326, y1: 1452, tone: 'light' }, // christmas-6
  '60956ff3-a502-4b1c-bab8-872346d390b5': { cat: 'greet_womens_day', x0: 108, x1: 973, y0: 1360, y1: 1483, tone: 'light' }, // womens-day-6
  '6524ddcf-13d9-4f71-a157-881084b0c655': { cat: 'greet_childrens_day', x0: 102, x1: 977, y0: 1324, y1: 1472, tone: 'light' }, // childrens-day-1
  '6683037c-1f66-455f-8f1f-d8208fbac05b': { cat: 'greet_wedding', x0: 144, x1: 936, y0: 1338, y1: 1437, tone: 'light' }, // wedding-3
  '66cb46ee-c964-4c0c-8343-faec9aa7621d': { cat: 'greet_qixi', x0: 126, x1: 953, y0: 1377, y1: 1488, tone: 'light' }, // qixi-3
  '676098da-24af-40bf-98cf-aa4cec3cd1b6': { cat: 'greet_valentines', x0: 117, x1: 963, y0: 1336, y1: 1449, tone: 'light' }, // valentines-1
  '6b8044c8-6f73-4941-b4f0-4c9af7e5ba4f': { cat: 'greet_qixi', x0: 100, x1: 980, y0: 1359, y1: 1472, tone: 'light' }, // qixi-4
  '6be71345-e20e-4127-bf20-7f0f3c3c79b2': { cat: 'greet_lantern', x0: 132, x1: 948, y0: 1389, y1: 1500, tone: 'light' }, // lantern-6
  '6c4ee1d5-27c4-4d81-8b9c-223810335c36': { cat: 'greet_opening', x0: 93, x1: 986, y0: 1337, y1: 1467, tone: 'dark' }, // opening-4
  '6cf5ab02-f97e-4101-a9f5-85f617e005de': { cat: 'greet_springfest', x0: 132, x1: 943, y0: 1346, y1: 1447, tone: 'dark' }, // springfest-5
  '6f058a36-7806-4e69-9c5f-a014d8966f0a': { cat: 'greet_double_ninth', x0: 132, x1: 946, y0: 1373, y1: 1477, tone: 'dark' }, // double-ninth-5
  '6fa872e3-a427-41bc-9490-174873243358': { cat: 'greet_veterans_day', x0: 132, x1: 947, y0: 1377, y1: 1467, tone: 'dark' }, // veterans-day-5
  '70b1cb87-16bd-48b0-b81b-d8665b558ab5': { cat: 'greet_lantern', x0: 105, x1: 976, y0: 1381, y1: 1487, tone: 'dark' }, // lantern-1
  '70cd6909-7a94-431f-92f6-6e4f34f9ff5d': { cat: 'greet_prenewyear', x0: 114, x1: 966, y0: 1416, y1: 1518, tone: 'dark' }, // prenewyear-3
  '73a9135e-4682-4597-9a0b-41da40e10a68': { cat: 'greet_newyear', x0: 69, x1: 1012, y0: 1401, y1: 1529, tone: 'light' }, // newyear-1
  '747371e2-74ce-45e6-be04-45d6691807ea': { cat: 'greet_thanks', x0: 136, x1: 935, y0: 1384, y1: 1497, tone: 'light' }, // thanks-1
  '76067355-7663-4c87-84e4-61beceee80f2': { cat: 'greet_double_ninth', x0: 123, x1: 957, y0: 1361, y1: 1469, tone: 'dark' }, // double-ninth-6
  '768f68b0-c449-4261-a747-5bd15b3695e1': { cat: 'greet_childrens_day', x0: 124, x1: 956, y0: 1320, y1: 1439, tone: 'light' }, // childrens-day-3
  '78fd788f-5eb5-472a-adc7-1133bb3ff24d': { cat: 'greet_mid_autumn', x0: 69, x1: 1012, y0: 1371, y1: 1485, tone: 'dark' }, // mid-autumn-2
  '7a274d78-9237-4abe-8e9c-bf61c1351ffb': { cat: 'greet_springfest', x0: 143, x1: 936, y0: 1351, y1: 1477, tone: 'dark' }, // springfest-6
  '7a96d4e7-0d0f-4db7-847a-692abdced1c3': { cat: 'greet_thanksgiving', x0: 145, x1: 935, y0: 1359, y1: 1453, tone: 'dark' }, // thanksgiving-3
  '7b079197-c95e-4256-b600-1d79f9cee818': { cat: 'greet_mothers_day', x0: 91, x1: 989, y0: 1328, y1: 1492, tone: 'light' }, // mothers-day-4
  '7b1b6eb1-3bc3-4949-83c6-cc2dc39de8a9': { cat: 'greet_st_patricks', x0: 113, x1: 963, y0: 1380, y1: 1475, tone: 'dark' }, // st-patricks-5
  '7dab32b5-6d29-4640-928b-3aef45dd79b3': { cat: 'greet_easter', x0: 104, x1: 978, y0: 1371, y1: 1486, tone: 'light' }, // easter-6
  '801f0de5-e29a-4e12-83e3-4673547e32ed': { cat: 'greet_qixi', x0: 129, x1: 951, y0: 1344, y1: 1456, tone: 'light' }, // qixi-5
  '814b1029-891d-4ad9-b0d4-35f01dbbbcae': { cat: 'greet_memorial_day', x0: 109, x1: 972, y0: 1363, y1: 1467, tone: 'light' }, // memorial-day-6
  '82920dd6-2a7f-4a16-a878-be2e0a330a09': { cat: 'greet_valentines', x0: 130, x1: 950, y0: 1399, y1: 1500, tone: 'light' }, // valentines-4
  '82b59914-bf4f-48f3-8878-2fe52aeb9a76': { cat: 'greet_housewarming', x0: 134, x1: 946, y0: 1380, y1: 1476, tone: 'dark' }, // housewarming-1
  '89e3c8ca-0f81-4500-844f-0cdb92c67702': { cat: 'greet_halloween', x0: 130, x1: 950, y0: 1352, y1: 1479, tone: 'dark' }, // halloween-6
  '8d5c7341-17f8-4361-a29f-d4904c69b496': { cat: 'greet_easter', x0: 105, x1: 974, y0: 1404, y1: 1517, tone: 'light' }, // easter-3
  '8dd1b716-0204-407a-bf88-b5af45c4fb0b': { cat: 'greet_st_patricks', x0: 105, x1: 975, y0: 1351, y1: 1471, tone: 'light' }, // st-patricks-2
  '8ed388f7-11b5-4901-90e8-b14fa24a8eb6': { cat: 'greet_veterans_day', x0: 133, x1: 947, y0: 1368, y1: 1456, tone: 'dark' }, // veterans-day-3
  '8ee60aa7-3bd5-4870-82a0-ec0837293a62': { cat: 'greet_birthday', x0: 124, x1: 957, y0: 1319, y1: 1431, tone: 'dark' }, // birthday-5
  '90d1e513-19ff-4364-b61a-b36577ea7bbb': { cat: 'greet_halloween', x0: 82, x1: 998, y0: 1314, y1: 1451, tone: 'light' }, // halloween-1（人工改 tone）
  '939986c8-68c9-438f-824f-d2de1129619c': { cat: 'greet_july4', x0: 97, x1: 985, y0: 1325, y1: 1441, tone: 'dark' }, // july4-1
  '96917905-e683-4eea-b98f-5d3e2f9b1def': { cat: 'greet_morning', x0: 108, x1: 971, y0: 1330, y1: 1455, tone: 'dark' }, // morning-3
  '96d50413-b9f4-4312-994e-51dfe9193993': { cat: 'greet_prenewyear', x0: 123, x1: 956, y0: 1331, y1: 1452, tone: 'dark' }, // prenewyear-2
  '96d9aca2-219e-4445-8300-1b039dda0f0a': { cat: 'greet_housewarming', x0: 90, x1: 990, y0: 1368, y1: 1471, tone: 'dark' }, // housewarming-5
  '9b093496-554b-4400-b503-4cd33c9a644a': { cat: 'greet_opening', x0: 96, x1: 983, y0: 1358, y1: 1467, tone: 'light' }, // opening-1
  '9b742be7-cf5b-45a8-a52c-c5f55cfbb0b8': { cat: 'greet_thanksgiving', x0: 116, x1: 964, y0: 1286, y1: 1389, tone: 'dark' }, // thanksgiving-2
  '9bd22bec-d6ab-4dc2-bfce-cf29e33fa8f3': { cat: 'greet_july4', x0: 131, x1: 949, y0: 1359, y1: 1464, tone: 'dark' }, // july4-6
  '9e56bf1a-5c73-459a-9db2-b8f101fd965e': { cat: 'greet_lantern', x0: 127, x1: 952, y0: 1374, y1: 1463, tone: 'dark' }, // lantern-4
  '9e580743-dff1-4d6f-b15c-ada2756c87b5': { cat: 'greet_womens_day', x0: 107, x1: 975, y0: 1369, y1: 1495, tone: 'light' }, // womens-day-2
  '9e8a69fd-a256-4ded-9983-085db90a0528': { cat: 'greet_christmas', x0: 105, x1: 974, y0: 1362, y1: 1475, tone: 'light' }, // christmas-2
  'a2081998-0c7e-4735-9768-8d0b26e9ec40': { cat: 'greet_st_patricks', x0: 118, x1: 962, y0: 1378, y1: 1486, tone: 'dark' }, // st-patricks-4
  'a233385b-35c8-457a-a425-71d7606442ba': { cat: 'greet_fathers_day', x0: 106, x1: 974, y0: 1353, y1: 1464, tone: 'light' }, // fathers-day-3
  'a28db072-61de-456b-b1fe-17a48e2186a4': { cat: 'greet_childrens_day', x0: 122, x1: 958, y0: 1339, y1: 1478, tone: 'light' }, // childrens-day-4
  'a7c8fb98-09ec-447b-9e8f-066928deb8fe': { cat: 'greet_double_ninth', x0: 119, x1: 961, y0: 1333, y1: 1434, tone: 'dark' }, // double-ninth-1
  'aa58f4da-5487-48b1-b5a2-ce13bc70ff75': { cat: 'greet_birthday', x0: 127, x1: 950, y0: 1380, y1: 1489, tone: 'dark' }, // birthday-6
  'aad856eb-ad1b-4328-b90f-a654d801424b': { cat: 'greet_winter_solstice', x0: 95, x1: 986, y0: 1367, y1: 1479, tone: 'light' }, // winter-solstice-6
  'ab5d79ea-70b2-4089-9a56-04c2ee57a375': { cat: 'greet_womens_day', x0: 112, x1: 968, y0: 1382, y1: 1487, tone: 'dark' }, // womens-day-5
  'ac6a011e-5a9a-4af0-982f-31d522c09313': { cat: 'greet_thanksgiving', x0: 115, x1: 965, y0: 1342, y1: 1452, tone: 'light' }, // thanksgiving-1
  'acacf402-a52b-418a-a76e-a53b33aeb930': { cat: 'greet_newyear', x0: 133, x1: 945, y0: 1372, y1: 1470, tone: 'light' }, // newyear-5
  'ad89e509-b81d-4e23-887e-12bd2b590b07': { cat: 'greet_housewarming', x0: 98, x1: 980, y0: 1305, y1: 1432, tone: 'light' }, // housewarming-3
  'ade33d42-7575-4cc2-b488-5ae8c1c2bf16': { cat: 'greet_winter_solstice', x0: 107, x1: 972, y0: 1398, y1: 1503, tone: 'light' }, // winter-solstice-1
  'ae4d3727-97fd-43c3-adc7-aec349e942e1': { cat: 'greet_housewarming', x0: 128, x1: 952, y0: 1381, y1: 1492, tone: 'dark' }, // housewarming-2
  'b032fcc2-ff04-4098-b27f-2cff55c8c682': { cat: 'greet_mothers_day', x0: 106, x1: 974, y0: 1357, y1: 1475, tone: 'light' }, // mothers-day-1
  'b1817e78-55f4-4ea9-803b-cce0e5d47d88': { cat: 'greet_birthday', x0: 94, x1: 986, y0: 1352, y1: 1485, tone: 'light' }, // birthday-2
  'b199e6a7-2b4e-42af-998b-98e4844089a0': { cat: 'greet_july4', x0: 113, x1: 967, y0: 1368, y1: 1473, tone: 'dark' }, // july4-4
  'b30afaea-1b90-4b23-a22a-b2328d693304': { cat: 'greet_fathers_day', x0: 113, x1: 966, y0: 1363, y1: 1458, tone: 'dark' }, // fathers-day-4
  'b3a0ddfb-424c-4cd5-9ca0-e9999a3363b6': { cat: 'greet_fathers_day', x0: 120, x1: 960, y0: 1360, y1: 1473, tone: 'dark' }, // fathers-day-2
  'b533ec0a-04e5-43da-8d77-67982de9f86d': { cat: 'greet_easter', x0: 103, x1: 975, y0: 1303, y1: 1412, tone: 'light' }, // easter-2
  'b555f02c-34d6-4f1f-89ae-eeab4a09bb0d': { cat: 'greet_labor_day', x0: 90, x1: 990, y0: 1389, y1: 1493, tone: 'light' }, // labor-day-3
  'b8126e72-989e-4164-a94b-e9ec62edfdfc': { cat: 'greet_wedding', x0: 107, x1: 973, y0: 1402, y1: 1498, tone: 'light' }, // wedding-1
  'b8289c1c-f49b-462d-9e35-fe8bcb6f2f55': { cat: 'greet_halloween', x0: 111, x1: 969, y0: 1330, y1: 1461, tone: 'dark' }, // halloween-2
  'b879fa1b-d418-4529-9898-51f67e113fb7': { cat: 'greet_mid_autumn', x0: 130, x1: 950, y0: 1379, y1: 1476, tone: 'dark' }, // mid-autumn-5
  'ba4ce5bd-0693-49a6-bcd1-d8b5ae0dfc54': { cat: 'greet_mothers_day', x0: 127, x1: 952, y0: 1350, y1: 1476, tone: 'light' }, // mothers-day-2
  'baa8ef77-22f2-40d3-9eba-cf5a3d1319a4': { cat: 'greet_fathers_day', x0: 124, x1: 958, y0: 1381, y1: 1493, tone: 'light' }, // fathers-day-1
  'bc44100e-bf45-4b31-91c5-3724d925d0d2': { cat: 'greet_thanks', x0: 106, x1: 969, y0: 1331, y1: 1459, tone: 'light' }, // thanks-3
  'bcde31e4-3081-4f87-b69d-ce8c35974f42': { cat: 'greet_opening', x0: 130, x1: 950, y0: 1365, y1: 1465, tone: 'dark' }, // opening-5
  'bda8cc05-1fba-4675-b8f4-77e403954ef3': { cat: 'greet_childrens_day', x0: 95, x1: 984, y0: 1377, y1: 1492, tone: 'light' }, // childrens-day-2
  'c103f367-2d8f-4056-ac02-ce22be82db0c': { cat: 'greet_newyear', x0: 138, x1: 941, y0: 1362, y1: 1460, tone: 'dark' }, // newyear-4
  'c4a10026-f043-4303-bcf3-2d7bb22acba4': { cat: 'greet_wedding', x0: 123, x1: 958, y0: 1348, y1: 1466, tone: 'light' }, // wedding-6
  'c71b522d-8712-48e9-9fb7-54d79176f595': { cat: 'greet_morning', x0: 112, x1: 968, y0: 1321, y1: 1462, tone: 'light' }, // morning-6
  'c8520623-6398-479c-bfbf-95eb355dd3ce': { cat: 'greet_womens_day', x0: 127, x1: 952, y0: 1374, y1: 1491, tone: 'light' }, // womens-day-4
  'c8f8a3dc-7614-4e1a-9be8-92081a0719f9': { cat: 'greet_springfest', x0: 138, x1: 942, y0: 1351, y1: 1454, tone: 'dark' }, // springfest-3
  'ca01ea07-f37d-4798-b509-4adaac0a8d49': { cat: 'greet_prenewyear', x0: 126, x1: 954, y0: 1359, y1: 1474, tone: 'dark' }, // prenewyear-4
  'ca520962-662f-408b-84b7-4f7b6e611fa4': { cat: 'greet_halloween', x0: 130, x1: 948, y0: 1370, y1: 1457, tone: 'light' }, // halloween-4
  'cc1605e0-9945-466a-9258-cb8a71a6e90f': { cat: 'greet_wedding', x0: 89, x1: 990, y0: 1373, y1: 1485, tone: 'light' }, // wedding-2
  'cce434bc-ea2f-4798-9b13-1e84a4c9f2f9': { cat: 'greet_housewarming', x0: 98, x1: 980, y0: 1337, y1: 1459, tone: 'dark' }, // housewarming-4
  'cf85c419-a322-4d08-a654-507f94504468': { cat: 'greet_veterans_day', x0: 112, x1: 966, y0: 1418, y1: 1509, tone: 'dark' }, // veterans-day-6
  'd322cc3b-79c4-4519-ba3f-9ab9f457ccdd': { cat: 'greet_winter_solstice', x0: 119, x1: 959, y0: 1378, y1: 1491, tone: 'dark' }, // winter-solstice-5
  'd5acc36b-ec6f-42a9-a7a0-5b8f24e79007': { cat: 'greet_easter', x0: 128, x1: 951, y0: 1370, y1: 1462, tone: 'dark' }, // easter-4
  'd635a8c5-8d74-4eae-9e63-5efd6541c9f6': { cat: 'greet_easter', x0: 128, x1: 951, y0: 1378, y1: 1484, tone: 'light' }, // easter-5
  'd8268d43-2c2e-45d8-9554-9bf42c814c75': { cat: 'greet_newyear', x0: 109, x1: 970, y0: 1369, y1: 1471, tone: 'light' }, // newyear-6
  'd941f2bb-9a33-4aa3-b0ab-47a836d5aa9e': { cat: 'greet_mothers_day', x0: 122, x1: 957, y0: 1390, y1: 1491, tone: 'dark' }, // mothers-day-5
  'da46537c-b60a-4f16-9040-62d2c9814ceb': { cat: 'greet_winter_solstice', x0: 109, x1: 971, y0: 1328, y1: 1466, tone: 'dark' }, // winter-solstice-3
  'ddcc1d84-6e21-4d55-b256-64e57b9cb774': { cat: 'greet_christmas', x0: 129, x1: 952, y0: 1339, y1: 1437, tone: 'dark' }, // christmas-4
  'de00be92-00d1-48f5-8f8e-703329017756': { cat: 'greet_labor_day', x0: 103, x1: 976, y0: 1383, y1: 1475, tone: 'dark' }, // labor-day-5
  'dfcbab4a-eb43-44e2-9542-6a109a1aa7a1': { cat: 'greet_fathers_day', x0: 91, x1: 988, y0: 1325, y1: 1456, tone: 'dark' }, // fathers-day-5
  'e02ee7eb-92b3-44b7-97c1-1d8829c81f9b': { cat: 'greet_st_patricks', x0: 117, x1: 962, y0: 1391, y1: 1489, tone: 'dark' }, // st-patricks-6
  'e069fc4b-6ab0-4eb2-bf06-680a2d8e3567': { cat: 'greet_mothers_day', x0: 118, x1: 962, y0: 1375, y1: 1473, tone: 'light' }, // mothers-day-6
  'e0e59215-83f4-4a4a-a783-6852369592dc': { cat: 'greet_newyear', x0: 90, x1: 990, y0: 1354, y1: 1465, tone: 'dark' }, // newyear-3
  'e1522515-df73-4f74-b0f2-3d5157a3c881': { cat: 'greet_springfest', x0: 160, x1: 917, y0: 1389, y1: 1485, tone: 'dark' }, // springfest-1
  'e34119c3-f7fe-46d3-9169-9c697b81154c': { cat: 'greet_dragon_boat', x0: 124, x1: 955, y0: 1326, y1: 1446, tone: 'dark' }, // dragon-boat-4
  'e518c99a-a6c9-4b83-8b13-553df18273e9': { cat: 'greet_wedding', x0: 94, x1: 984, y0: 1409, y1: 1530, tone: 'light' }, // wedding-5
  'e928c9e1-9986-434d-857a-e2447b2992f3': { cat: 'greet_veterans_day', x0: 116, x1: 964, y0: 1361, y1: 1488, tone: 'light' }, // veterans-day-2
  'e93882e5-08c9-4bf5-afeb-8b6fe14a9490': { cat: 'greet_morning', x0: 122, x1: 958, y0: 1331, y1: 1437, tone: 'light' }, // morning-5
  'e97305cc-7ad3-4196-8987-63ee18ec20ce': { cat: 'greet_dragon_boat', x0: 126, x1: 954, y0: 1377, y1: 1489, tone: 'dark' }, // dragon-boat-3
  'ec913305-4004-4d96-b918-2fa3eae2ed8a': { cat: 'greet_dragon_boat', x0: 107, x1: 974, y0: 1321, y1: 1443, tone: 'dark' }, // dragon-boat-2
  'ecf28c28-510c-43a0-af95-c2c960004b5e': { cat: 'greet_st_patricks', x0: 89, x1: 992, y0: 1324, y1: 1444, tone: 'dark' }, // st-patricks-1
  'efdb980d-31f5-408d-a73e-cab2975e660e': { cat: 'greet_lantern', x0: 126, x1: 950, y0: 1361, y1: 1472, tone: 'dark' }, // lantern-2
  'efebfdad-5fe1-457b-82ae-e4ac95110000': { cat: 'greet_birthday', x0: 126, x1: 952, y0: 1322, y1: 1442, tone: 'light' }, // birthday-1
  'f1250a59-0aeb-4cf0-af91-9980342482f5': { cat: 'greet_childrens_day', x0: 109, x1: 973, y0: 1367, y1: 1472, tone: 'light' }, // childrens-day-5
  'f170a0c9-0b7d-47a4-8f9f-112e68c3c4ca': { cat: 'greet_mid_autumn', x0: 122, x1: 957, y0: 1370, y1: 1483, tone: 'dark' }, // mid-autumn-3
  'f385ac77-463b-4e77-b18b-7bd0e7e6175a': { cat: 'greet_halloween', x0: 136, x1: 942, y0: 1371, y1: 1501, tone: 'dark' }, // halloween-3
  'fc7542f9-94e0-434f-9309-7b17d8e334bf': { cat: 'greet_labor_day', x0: 111, x1: 968, y0: 1399, y1: 1490, tone: 'dark' }, // labor-day-6
  'fde6fcd8-2b57-43fd-8e77-22c4a41003a3': { cat: 'greet_mothers_day', x0: 124, x1: 953, y0: 1392, y1: 1496, tone: 'light' }, // mothers-day-3
  'ff4803cf-c6b8-4495-969a-29d0d8983b5e': { cat: 'greet_valentines', x0: 126, x1: 954, y0: 1324, y1: 1438, tone: 'dark' }, // valentines-3
};

/** 没有牌匾或量不准的模板：出图时不往牌匾里写字。2026-12-25 这 171 张每张都有牌匾、都量准了，暂时为空。 */
export const NO_PLAQUE: string[] = [];

/**
 * 画面中间/中下部是前景主体（举杯的手、握手、端茶的手、人物、情侣）的模板：不能往上放抠图人像。
 * 2026-12-25 看缩略图逐张判的；远处很小的人影（如 wedding-1、qixi-2、thanks-5）不算。
 */
export const CENTER_SUBJECT: string[] = [
  '32095502-bfb8-4652-a5da-704bef200ad6', // double-ninth-4（12/25 看成品图：人像正好挡住两位老人，加进来）
  '6524ddcf-13d9-4f71-a157-881084b0c655', // childrens-day-1
  '768f68b0-c449-4261-a747-5bd15b3695e1', // childrens-day-3
  'ddcc1d84-6e21-4d55-b256-64e57b9cb774', // christmas-4
  '76067355-7663-4c87-84e4-61beceee80f2', // double-ninth-6
  'baa8ef77-22f2-40d3-9eba-cf5a3d1319a4', // fathers-day-1
  'a233385b-35c8-457a-a425-71d7606442ba', // fathers-day-3
  '30c8d136-a14e-45da-9b7f-21e1e1b46b8d', // fathers-day-6
  '3fa1538f-dc2f-4d8a-99f4-bcbbf917c770', // july4-3
  'ba4ce5bd-0693-49a6-bcd1-d8b5ae0dfc54', // mothers-day-2
  '73a9135e-4682-4597-9a0b-41da40e10a68', // newyear-1
  '52e68ce1-94db-4cd3-95de-1acdf2f6894e', // thanks-2
  '55a7be5e-3e6a-4b15-a3f6-ee85b549c0c3', // thanks-4
  '7a96d4e7-0d0f-4db7-847a-692abdced1c3', // thanksgiving-3
  '2a6d6be0-3f9b-4a9c-a43b-8a7b759a4c7e', // valentines-5
  '530bf5d1-5d3d-4c34-8e0e-f6924a8a094a', // veterans-day-1
  '485f279b-6579-4dc6-83f5-1add10a58530', // veterans-day-4
  '6683037c-1f66-455f-8f1f-d8208fbac05b', // wedding-3
  'c4a10026-f043-4303-bcf3-2d7bb22acba4', // wedding-6
  '3783f682-f136-4afa-baab-ce420bdadd83', // womens-day-1
];
