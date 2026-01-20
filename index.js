const fs = require("fs");
const path = require("path");

// 닉네임 관리
const NICKMAP_PATH = path.join(__dirname, "nickmap.json");
function loadNickMap() {
  try {
    return JSON.parse(fs.readFileSync(NICKMAP_PATH, "utf8"));
  } catch {
    return {};
  }
}
function saveNickMap(map) {
  fs.writeFileSync(NICKMAP_PATH, JSON.stringify(map, null, 2), "utf8");
}

const GUILD_CONFIG_PATH = path.join(__dirname, "guildConfig.json");

function loadGuildConfig() {
  try { return JSON.parse(fs.readFileSync(GUILD_CONFIG_PATH, "utf8")); }
  catch { return {}; }
}
function saveGuildConfig(cfg) {
  fs.writeFileSync(GUILD_CONFIG_PATH, JSON.stringify(cfg, null, 2), "utf8");
}
function getWelcomeChannelIds(cfg, guildId) {
  const arr = cfg[guildId]?.welcomeChannelIds;
  return Array.isArray(arr) ? arr : [];
}
function setWelcomeChannelIds(cfg, guildId, ids) {
  cfg[guildId] = cfg[guildId] ?? {};
  cfg[guildId].welcomeChannelIds = ids;
}

// key: `${guildId}:${userId}` -> customName
function makeKey(guildId, userId) {
  return `${guildId}:${userId}`;
}

const { Client, GatewayIntentBits, PermissionsBitField } = require("discord.js");
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  entersState,
  VoiceConnectionStatus,
  StreamType,
} = require("@discordjs/voice");


function assertAdminOnly(interaction) {
  // Manage Guild 권한이 있는 사람만 허용
  const ok = interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild);
  if (!ok) {
    interaction.reply({ content: "이 커맨드는 관리자(서버 관리)만 사용할 수 있어.", ephemeral: true })
      .catch(() => {});
    return false;
  }
  return true;
}

const googleTTS = require("google-tts-api");
const config = require("./config.json");

const TOKEN = config.token;

// 같은 유저가 짧은 시간에 들락날락할 때 스팸 방지 (ms)
const COOLDOWN_MS = 5000;
const lastSpokenAt = new Map(); // userId -> timestamp

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers,
  ],
});

const player = createAudioPlayer();

async function speakInChannel(voiceChannel, text) {
  const url = googleTTS.getAudioUrl(text, {
    lang: "ko",
    slow: false,
    host: "https://translate.google.com",
  });

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: voiceChannel.guild.id,
    adapterCreator: voiceChannel.guild.voiceAdapterCreator,
    selfDeaf: false,
  });

  await entersState(connection, VoiceConnectionStatus.Ready, 10_000);

  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`TTS fetch failed: ${res.status} ${res.statusText}`);
  }

  // ✅ 여기서 resource를 정의함
  const resource = createAudioResource(res.body, {
    inputType: StreamType.Arbitrary,
  });

  connection.subscribe(player);
  player.play(resource);

  player.once(AudioPlayerStatus.Idle, () => {
    try { connection.destroy(); } catch {}
  });
}


client.on("voiceStateUpdate", async (oldState, newState) => {
  try {
    const joined = !oldState.channelId && newState.channelId;
    if (!joined) return;

    const channel = newState.channel;
    if (!channel) return;

    // 봇 자신이면 무시
    if (newState.member.user.bot) return;

    // ✅ 여러 채널 허용: 설정된 채널 목록에 포함될 때만
    const cfg = loadGuildConfig();
    const allowedIds = getWelcomeChannelIds(cfg, newState.guild.id);
    if (allowedIds.length === 0) return;
    if (!allowedIds.includes(channel.id)) return;

    // 쿨다운
    const now = Date.now();
    const last = lastSpokenAt.get(newState.member.id) || 0;
    if (now - last < COOLDOWN_MS) return;
    lastSpokenAt.set(newState.member.id, now);

    // 호칭 적용(있으면 커스텀, 없으면 displayName)
    const map = loadNickMap();
    const key = makeKey(newState.guild.id, newState.member.id);
    const nameToCall = map[key] ?? newState.member.displayName;

    await speakInChannel(channel, `${nameToCall} 어서오세요.`);
  } catch (e) {
    console.error(e);
  }
});

client.once("ready", () => {
  console.log(`Logged in as ${client.user.tag}`);
});

// Splash Commnad

client.on("interactionCreate", async (interaction) => {
  // =========================
  // 1) Autocomplete 처리
  // =========================
  if (interaction.isAutocomplete()) {
  const cmd = interaction.commandName;
  const focused = interaction.options.getFocused(true);

  // ----- 알림해제: "채널" 자동완성 (설정된 채널만) -----
  if (cmd === "알림해제" && focused.name === "채널") {
    const cfg = loadGuildConfig();
    const ids = getWelcomeChannelIds(cfg, interaction.guildId);

    const q = String(focused.value ?? "").toLowerCase();

    const choices = ids.map((id) => {
      const ch = interaction.guild.channels.cache.get(id);
      return { name: ch ? ch.name : `(알 수 없음: ${id})`, value: id };
    });

    const filtered = choices
      .filter((c) => c.name.toLowerCase().includes(q) || c.value.includes(q))
      .slice(0, 25);

    return interaction.respond(filtered);
  }

  // ----- 호칭설정/호칭삭제: "대상" 자동완성 (서버 멤버) -----
  if ((cmd === "호칭설정" || cmd === "호칭삭제") && focused.name === "대상") {
    const q = String(focused.value ?? "").toLowerCase();

    // 캐시에 없는 멤버가 있을 수 있어서 검색(fecth)도 섞어줌
    // 너무 자주 전체 fetch는 부담이라, 입력이 조금이라도 있을 때만 fetch 권장
    let members = interaction.guild.members.cache;

    if (q.length >= 1) {
      try {
        // Discord가 제공하는 "멤버 검색" (부분 이름 검색)
        await interaction.guild.members.fetch({ query: focused.value, limit: 25 });
        members = interaction.guild.members.cache;
      } catch {}
    }

    const choices = [...members.values()]
      .filter(m => !m.user.bot)
      .map(m => ({
        name: `${m.displayName} (${m.user.username})`,
        value: m.id, // userId
      }))
      .filter(c => c.name.toLowerCase().includes(q) || c.value.includes(q))
      .slice(0, 25);

    return interaction.respond(choices);
  }

  return interaction.respond([]);
}


  // =========================
  // 2) Slash command 처리
  // =========================
  if (!interaction.isChatInputCommand()) return;

  // ✅ 관리자 제한 (여기서 통일)
  if (
    ["알림설정", "알림해제", "알림확인", "호칭설정", "호칭삭제", "호칭목록"].includes(
      interaction.commandName
    )
  ) {
    if (!assertAdminOnly(interaction)) return;
  }

  // ===== 호칭설정 (채널 인원 선택 + 원하는 호칭 지정) =====
  if (interaction.commandName === "호칭설정") {
  const targetUserId = interaction.options.getString("대상", true);
  const name = interaction.options.getString("이름", true).trim();

  if (name.length < 1 || name.length > 20) {
    return interaction.reply({ content: "이름은 1~20자로 설정해줘.", ephemeral: true });
  }

  // 자동완성 우회 방지: 길드 멤버인지 확인
  let targetMember = interaction.guild.members.cache.get(targetUserId);
  if (!targetMember) {
    try { targetMember = await interaction.guild.members.fetch(targetUserId); } catch {}
  }
  if (!targetMember) {
    return interaction.reply({ content: "그 유저를 서버에서 찾을 수 없어.", ephemeral: true });
  }

  const map = loadNickMap();
  const key = makeKey(interaction.guildId, targetUserId);
  map[key] = name;
  saveNickMap(map);

  return interaction.reply({
    content: `OK! **${targetMember.displayName}** 님을 앞으로 **${name}**(으)로 부를게.`,
    ephemeral: true,
  });
}

if (interaction.commandName === "호칭삭제") {
  const targetUserId = interaction.options.getString("대상", true);

  let targetMember = interaction.guild.members.cache.get(targetUserId);
  if (!targetMember) {
    try { targetMember = await interaction.guild.members.fetch(targetUserId); } catch {}
  }
  if (!targetMember) {
    return interaction.reply({ content: "그 유저를 서버에서 찾을 수 없어.", ephemeral: true });
  }

  const map = loadNickMap();
  const key = makeKey(interaction.guildId, targetUserId);

  if (!map[key]) {
    return interaction.reply({ content: "설정된 호칭이 없어.", ephemeral: true });
  }

  delete map[key];
  saveNickMap(map);

  return interaction.reply({
    content: `OK! **${targetMember.displayName}** 님의 호칭을 삭제했어.`,
    ephemeral: true,
  });
}

// 호칭 목록
if (interaction.commandName === "호칭목록") {
  const map = loadNickMap();
  const prefix = `${interaction.guildId}:`;

  // 이 서버에 해당하는 항목만 추출
  const entries = Object.entries(map)
    .filter(([k, v]) => k.startsWith(prefix) && typeof v === "string" && v.trim().length > 0)
    .map(([k, v]) => {
      const userId = k.slice(prefix.length);
      return { userId, name: v.trim() };
    });

  if (entries.length === 0) {
    return interaction.reply({ content: "현재 서버에 설정된 호칭이 없어.", ephemeral: true });
  }

  // 멤버 이름(표시이름) 가져오기: 캐시 우선, 없으면 fetch 시도
  const lines = [];
  for (const e of entries) {
    let member = interaction.guild.members.cache.get(e.userId);
    if (!member) {
      try { member = await interaction.guild.members.fetch(e.userId); } catch {}
    }
    const display = member ? member.displayName : `(알 수 없음: ${e.userId})`;
    lines.push(`• ${display} → ${e.name}`);
  }

  // 메시지 길이 제한(2000자) 대비: 너무 길면 앞부분만 표시 + 안내
  const header = `현재 호칭 설정 목록 (${entries.length}명):\n`;
  let body = "";
  for (const line of lines) {
    if ((header.length + body.length + line.length + 1) > 1900) { // 여유
      body += `\n... (너무 길어서 일부만 표시했어)`;
      break;
    }
    body += (body ? "\n" : "") + line;
  }

  return interaction.reply({
    content: header + body,
    ephemeral: true,
  });
}

  // ===== 여러 채널 알림설정(추가) =====
  if (interaction.commandName === "알림설정") {
    const ch = interaction.options.getChannel("채널", true);

    const cfg = loadGuildConfig();
    const ids = getWelcomeChannelIds(cfg, interaction.guildId);

    if (ids.includes(ch.id)) {
      return interaction.reply({
        content: `이미 **${ch.name}** 채널은 알림 목록에 있어.`,
        ephemeral: true,
      });
    }

    ids.push(ch.id);
    setWelcomeChannelIds(cfg, interaction.guildId, ids);
    saveGuildConfig(cfg);

    return interaction.reply({
      content: `OK! **${ch.name}** 채널을 알림 목록에 추가했어. (총 ${ids.length}개)`,
      ephemeral: true,
    });
  }

  // ===== 여러 채널 알림해제(제거) : autocomplete로 channelId 받음 =====
  if (interaction.commandName === "알림해제") {
    const channelId = interaction.options.getString("채널", true); // channelId

    const cfg = loadGuildConfig();
    const ids = getWelcomeChannelIds(cfg, interaction.guildId);

    if (!ids.includes(channelId)) {
      return interaction.reply({
        content: "그 채널은 현재 알림 목록에 없어.",
        ephemeral: true,
      });
    }

    const newIds = ids.filter((id) => id !== channelId);
    setWelcomeChannelIds(cfg, interaction.guildId, newIds);
    saveGuildConfig(cfg);

    const ch = interaction.guild.channels.cache.get(channelId);
    const name = ch?.name ?? channelId;

    return interaction.reply({
      content: `OK! **${name}** 채널을 알림 목록에서 제거했어. (남은 ${newIds.length}개)`,
      ephemeral: true,
    });
  }

  // ===== 알림확인(목록 출력) =====
  if (interaction.commandName === "알림확인") {
    const cfg = loadGuildConfig();
    const ids = getWelcomeChannelIds(cfg, interaction.guildId);

    if (ids.length === 0) {
      return interaction.reply({
        content: "현재 설정된 입장 TTS 음성 채널이 없어.",
        ephemeral: true,
      });
    }

    const names = ids.map((id) => {
      const c = interaction.guild.channels.cache.get(id);
      return c ? `• ${c.name}` : `• (알 수 없음: ${id})`;
    });

    return interaction.reply({
      content: `현재 입장 TTS 채널 목록(${ids.length}개):\n${names.join("\n")}`,
      ephemeral: true,
    });
  }
});


client.login(TOKEN);
