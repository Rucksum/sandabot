const { REST, Routes, SlashCommandBuilder, ChannelType, PermissionFlagsBits } = require("discord.js");
const config = require("./config.json");
const adminPerm = PermissionFlagsBits.ManageGuild;

const commands = [
  new SlashCommandBuilder()
    .setName("호칭설정")
    .setDescription("서버 멤버의 호칭을 설정합니다.")
    .addStringOption(opt =>
      opt.setName("대상")
        .setDescription("서버 멤버 검색/선택")
        .setRequired(true)
        .setAutocomplete(true)
    )
    .addStringOption(opt =>
      opt.setName("이름")
        .setDescription("예: 모험가님, 길마님, 용사님")
        .setRequired(true)
        .setMaxLength(20)
    )
    .setDefaultMemberPermissions(adminPerm),

  new SlashCommandBuilder()
    .setName("호칭삭제")
    .setDescription("서버 멤버의 호칭을 삭제합니다.")
    .addStringOption(opt =>
      opt.setName("대상")
        .setDescription("서버 멤버 검색/선택")
        .setRequired(true)
        .setAutocomplete(true)
    )
    .setDefaultMemberPermissions(adminPerm),

new SlashCommandBuilder()
  .setName("호칭목록")
  .setDescription("현재 서버에서 호칭이 설정된 멤버 목록을 보여줍니다.")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  new SlashCommandBuilder()
    .setName("알림설정")
    .setDescription("입장 TTS가 동작할 음성 채널을 추가합니다.")
    .addChannelOption(opt =>
      opt.setName("채널")
        .setDescription("추가할 음성 채널")
        .setRequired(true)
        .addChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice)
    )
    // ✅ 커맨드 자체가 관리자에게만 보이도록(권장)
    .setDefaultMemberPermissions(adminPerm),

new SlashCommandBuilder()
  .setName("알림해제")
  .setDescription("입장 TTS 채널을 목록에서 제거합니다.")
  .addStringOption(opt =>
    opt.setName("채널")
      .setDescription("제거할 채널(설정된 목록에서 선택)")
      .setRequired(true)
      .setAutocomplete(true)
  )
  .setDefaultMemberPermissions(adminPerm),

  new SlashCommandBuilder()
    .setName("알림확인")
    .setDescription("현재 설정된 입장 TTS 음성 채널 목록을 확인합니다.")
    .setDefaultMemberPermissions(adminPerm),

].map(c => c.toJSON());

const rest = new REST({ version: "10" }).setToken(config.token);

(async () => {
  await rest.put(
    Routes.applicationGuildCommands(config.clientId, config.guildId),
    { body: commands }
  );
  console.log("Slash commands registered.");
})();
