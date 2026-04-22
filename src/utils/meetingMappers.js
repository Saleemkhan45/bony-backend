export function toPublicUser(user) {
  if (!user) {
    return null;
  }

  return {
    id: user.id,
    userId: user.client_user_id,
    fullName: user.full_name ?? user.display_name,
    userName: user.display_name,
    email: user.email ?? null,
    avatarUrl: user.avatar_url ?? null,
    createdAt: user.created_at,
  };
}

export function toPublicRoom(
  room,
  {
    hostUserId = null,
    presenterUserId = null,
    spotlightUserId = null,
  } = {},
) {
  if (!room) {
    return null;
  }

  return {
    id: room.id,
    roomCode: room.room_code,
    title: room.title,
    hostUserId: hostUserId ?? room.host_user_id,
    presenterUserId: presenterUserId ?? null,
    spotlightUserId: spotlightUserId ?? null,
    isLocked: room.is_locked ?? false,
    waitingRoomEnabled: room.waiting_room_enabled ?? false,
    roomSettings: {
      isLocked: room.is_locked ?? false,
      waitingRoomEnabled: room.waiting_room_enabled ?? false,
      chatEnabled: room.chat_enabled ?? true,
      raiseHandEnabled: room.raise_hand_enabled ?? true,
      screenShareEnabled: room.screen_share_enabled ?? true,
    },
    isActive: room.is_active,
    createdAt: room.created_at,
    endedAt: room.ended_at,
  };
}

export function toPublicParticipant(participant, hostAppUserId) {
  if (!participant) {
    return null;
  }

  const appUser = participant.user ?? participant.users ?? null;
  const clientUserId = appUser?.client_user_id ?? participant.client_user_id ?? null;
  const displayName =
    appUser?.display_name ?? participant.display_name_snapshot ?? participant.user_name ?? 'Participant';

  return {
    participantId: participant.id,
    userId: clientUserId,
    userName: displayName,
    isHost: participant.is_host || participant.user_id === hostAppUserId,
    audioEnabled: participant.mic_enabled,
    videoEnabled: participant.camera_enabled,
    role: participant.role ?? (participant.is_host ? 'host' : 'participant'),
    handRaised: participant.hand_raised,
    handRaisedAt: participant.hand_raised_at ?? null,
    isPresenting: participant.is_presenting ?? false,
    admissionStatus: participant.admission_status ?? 'admitted',
    joinedAt: participant.joined_at,
    admittedAt: participant.admitted_at ?? null,
    deniedAt: participant.denied_at ?? null,
    leftAt: participant.left_at ?? null,
  };
}

export function toPublicMessage(message) {
  if (!message) {
    return null;
  }

  const appUser = message.user ?? message.users ?? null;
  const text = message.content ?? message.message ?? '';
  const senderId = appUser?.client_user_id ?? message.client_user_id ?? null;
  const senderName = appUser?.display_name ?? message.sender_name ?? 'Participant';

  return {
    id: message.id,
    senderId,
    senderName,
    text,
    content: text,
    type: 'user',
    createdAt: message.created_at,
  };
}

export function toPublicRecording(recording, recordedBy = null) {
  if (!recording) {
    return null;
  }

  const appUser = recordedBy ?? recording.user ?? recording.users ?? null;

  return {
    id: recording.id,
    roomId: recording.room_id,
    recordedBy: appUser?.client_user_id ?? null,
    recordedByName: appUser?.display_name ?? null,
    fileUrl: recording.file_url,
    filePath: recording.file_path,
    fileName: recording.file_name,
    fileSize: recording.file_size,
    createdAt: recording.created_at,
  };
}

export function toPublicMeetingEvent(
  event,
  {
    actorUserId = null,
    actorUserName = null,
    targetUserId = null,
    targetUserName = null,
  } = {},
) {
  if (!event) {
    return null;
  }

  return {
    id: event.id,
    roomId: event.room_id,
    eventType: event.event_type,
    actorUserId,
    actorUserName,
    targetUserId,
    targetUserName,
    payload: event.payload ?? {},
    createdAt: event.created_at,
  };
}

export function toPublicRecordingSession(
  recordingSession,
  {
    startedByUserId = null,
    startedByUserName = null,
    stoppedByUserId = null,
    stoppedByUserName = null,
  } = {},
) {
  if (!recordingSession) {
    return null;
  }

  return {
    id: recordingSession.id,
    roomId: recordingSession.room_id,
    startedByUserId,
    startedByUserName,
    stoppedByUserId,
    stoppedByUserName,
    status: recordingSession.status,
    provider: recordingSession.provider,
    fileUrl: recordingSession.file_url ?? null,
    filePath: recordingSession.file_path ?? null,
    startedAt: recordingSession.started_at,
    stoppedAt: recordingSession.stopped_at ?? null,
    createdAt: recordingSession.created_at,
  };
}

export function toPublicTranscriptSegment(
  segment,
  {
    speakerUserId = null,
    speakerUserName = null,
  } = {},
) {
  if (!segment) {
    return null;
  }

  return {
    id: segment.id,
    roomId: segment.room_id,
    speakerUserId,
    speakerUserName,
    speakerLabel: segment.speaker_label ?? speakerUserName ?? null,
    content: segment.content,
    isFinal: segment.is_final ?? false,
    startedAt: segment.started_at,
    endedAt: segment.ended_at ?? null,
    createdAt: segment.created_at,
  };
}

export function toPublicMeetingSummary(summary) {
  if (!summary) {
    return null;
  }

  return {
    id: summary.id,
    roomId: summary.room_id,
    status: summary.status,
    summaryText: summary.summary_text ?? '',
    actionItems: Array.isArray(summary.action_items) ? summary.action_items : [],
    decisions: Array.isArray(summary.decisions) ? summary.decisions : [],
    generatedBy: summary.generated_by ?? 'system',
    createdAt: summary.created_at,
    updatedAt: summary.updated_at,
  };
}

export function toPublicQualitySample(
  sample,
  {
    userId = null,
    userName = null,
  } = {},
) {
  if (!sample) {
    return null;
  }

  return {
    id: sample.id,
    roomId: sample.room_id,
    userId,
    userName,
    packetLossPct: sample.packet_loss_pct ?? null,
    jitterMs: sample.jitter_ms ?? null,
    roundTripTimeMs: sample.round_trip_time_ms ?? null,
    audioBitrateKbps: sample.audio_bitrate_kbps ?? null,
    videoBitrateKbps: sample.video_bitrate_kbps ?? null,
    qualityLabel: sample.quality_label ?? 'unknown',
    sampledAt: sample.sampled_at,
  };
}

export function toPublicRoomQualitySummary(summary) {
  if (!summary) {
    return null;
  }

  return {
    qualityLabel: summary.qualityLabel ?? 'unknown',
    participantCount: summary.participantCount ?? 0,
    sampleCount: summary.sampleCount ?? 0,
    updatedAt: summary.updatedAt ?? null,
    worstParticipantUserId: summary.worstParticipantUserId ?? null,
    worstParticipantUserName: summary.worstParticipantUserName ?? null,
    averagePacketLossPct: summary.averagePacketLossPct ?? null,
    averageJitterMs: summary.averageJitterMs ?? null,
    averageRoundTripTimeMs: summary.averageRoundTripTimeMs ?? null,
  };
}
