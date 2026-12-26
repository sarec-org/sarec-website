/**
 * 人工改的人像位置（看成品图逐张判的，优先于自动算的 greetingPortraitPos.ts）：[脸的中心 x, 脸宽]。
 * 指令 173 ＋ ChatGPT 东哥视角 r1：人像不能挡住节日主体（月亮、生肖、蛋糕……）。
 */
export const PORTRAIT_FIX: Record<string, [number, number]> = {
  'efebfdad-5fe1-457b-82ae-e4ac95110000': [250, 125], // greet_birthday-1：蛋糕在中间偏右，人像靠左、小一号
  '21411fca-2741-46ce-8c27-8e2a4a309223': [800, 140], // greet_mid_autumn：月亮在中间偏左
  'b879fa1b-d418-4529-9898-51f67e113fb7': [300, 140], // greet_mid_autumn：月亮在正中、船在右
  '6cf5ab02-f97e-4101-a9f5-85f617e005de': [820, 140], // greet_springfest：金羊在左
  'e1522515-df73-4f74-b0f2-3d5157a3c881': [280, 140], // greet_springfest：剪纸羊在中间偏右
  '9e56bf1a-5c73-459a-9db2-b8f101fd965e': [800, 140], // greet_lantern：月亮在中间偏左、灯笼在右下
};
