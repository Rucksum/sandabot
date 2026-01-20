const { REST, Routes, SlashCommandBuilder } = require("discord.js");
const { token, clientId, guildId } = require("./config.json");

const commands = [
  new SlashCommandBuilder()
    .setName("play")
    .setDescription("노래 재생")
    .addStringOption(opt =>
      opt.setName("query").setDescription("유튜브 URL 또는 검색어").setRequired(true)
    ),

  new SlashCommandBuilder().setName("skip").setDescription("스킵"),
  new SlashCommandBuilder().setName("stop").setDescription("정지(나가기)"),
].map(c => c.toJSON());

const rest = new REST({ version: "10" }).setToken(token);

(async () => {
  await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body: commands });
  console.log("✅ Commands deployed");
})();
