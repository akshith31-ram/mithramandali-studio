export type ModuleId =
  | 'dashboard'
  | 'projects'
  | 'story-lab'
  | 'mind-maps'
  | 'beat-board'
  | 'screenplay'
  | 'audio-studio'
  | 'timeline'
  | 'shot-list'
  | 'storyboard'
  | 'production'
  | 'assets'
  | 'ai-assistant'
  | 'export-center'
  | 'settings';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export interface ProjectProgress {
  characters_count: number;
  mind_maps_count?: number;
  beats_count: number;
  scenes_count: number;
  shots_count: number;
  storyboard_panels_count: number;
  audio_tracks_count: number;
  tasks_total: number;
  tasks_completed: number;
  assets_count: number;
  completion_pct: number;
  readiness_score?: number;
}

export interface ProjectSettings {
  id: string;
  project_id: string;
  default_fps: number;
  aspect_ratio: string;
  screenplay_font_size: number;
  autosave_interval_sec: number;
  custom_notes: string;
}

export interface ProjectFolderStat {
  bytes: number;
  files: number;
}

export interface ProjectBackupArchive {
  filename: string;
  bytes: number;
  modified_at: string;
}

export interface ProjectStorageSummary {
  total_bytes: number;
  audio: ProjectFolderStat;
  assets: ProjectFolderStat;
  storyboards: ProjectFolderStat;
  exports: ProjectFolderStat;
  backups: ProjectFolderStat;
  backup_archives: ProjectBackupArchive[];
}

export interface Project {
  id: string;
  slug: string;
  title: string;
  project_type: string;
  short_description: string;
  genre: string;
  language: string;
  status: string;
  target_duration: string;
  creation_date: string;
  cover_image_path: string;
  format_preset?: string;
  aspect_ratio?: string;
  logline_short?: string;
  tags_json?: string;
  accent_color?: string;
  poster_path?: string;
  last_backup_at?: string | null;
  is_archived: boolean;
  last_opened_at: string;
  created_at: string;
  updated_at: string;
  progress?: ProjectProgress | null;
  settings?: ProjectSettings | null;
  storage_summary?: ProjectStorageSummary | null;
  drive_linked?: boolean;
  last_activity_at?: string | null;
}

export interface NoteItem {
  id: string;
  project_id: string | null;
  title: string;
  content: string;
  category: string;
  pinned: boolean;
  is_pinned?: boolean;
  color_accent?: string;
  sort_order?: number;
  linked_entity_type: string;
  linked_entity_id: string;
  created_at: string;
  updated_at: string;
}

export interface ActivityLogItem {
  id: string;
  project_id: string;
  module: string;
  action: string;
  summary: string;
  entity_type: string;
  entity_id: string;
  target_route?: ModuleId;
  target_id?: string;
  repeat_count?: number;
  created_at: string;
}

export interface PipelineStageBreakdown {
  key: string;
  index: string;
  label: string;
  route: ModuleId;
  count: number;
  planned: number;
  completed: number;
  weight: number;
  score: number;
  sub_label: string;
  gap: string;
}

export interface NextActionItem {
  id: string;
  title: string;
  reason: string;
  route: ModuleId;
  entity_id: string;
  priority: string;
}

export interface PipelineCounts {
  characters: number;
  mind_maps: number;
  beats: number;
  scenes: number;
  audio: number;
  shots: number;
  boards: number;
  tasks: number;
  characters_fleshed: number;
  characters_placeholder: number;
  mind_map_nodes: number;
  beats_locked: number;
  beats_draft: number;
  scenes_draft: number;
  scenes_locked: number;
  audio_cues: number;
  shots_planned: number;
  shots_done: number;
  boards_with_art: number;
  tasks_pending: number;
  tasks_done: number;
  assets: number;
  ideas: number;
  world_entries: number;
}

export interface ProjectDashboardData {
  project: Project;
  pipeline_counts: PipelineCounts;
  stage_breakdown: PipelineStageBreakdown[];
  readiness_score: number;
  next_actions: NextActionItem[];
  pending_tasks: Array<{
    id: string;
    project_id: string;
    title: string;
    department: string;
    priority: string;
    status: string;
    due_date: string;
  }>;
  recent_scenes: Array<{
    id: string;
    project_id: string;
    scene_number: number;
    slugline: string;
    status: string;
    updated_at: string;
  }>;
  notes: NoteItem[];
  activities: ActivityLogItem[];
}

export interface SearchIndexItem {
  id: string;
  type: 'scene' | 'shot' | 'board' | 'character' | 'beat' | 'idea' | 'task' | 'note' | 'mind_map' | string;
  title: string;
  subtitle: string;
  route: ModuleId;
  status: string;
  project_id: string;
}

export interface DashboardData {
  recent_projects: Project[];
  active_projects_count: number;
  archived_projects_count: number;
  pending_tasks: Array<{
    id: string;
    project_id: string;
    title: string;
    department: string;
    priority: string;
    status: string;
    due_date: string;
  }>;
  recent_scenes: Array<{
    id: string;
    project_id: string;
    scene_number: number;
    slugline: string;
    status: string;
    updated_at: string;
  }>;
  notes: NoteItem[];
  activities: ActivityLogItem[];
}

export interface IdeaAttachment {
  id: string;
  kind: 'image' | 'audio' | string;
  rel_path: string;
  filename: string;
  mime?: string;
  bytes?: number;
  created_at?: string;
}

export interface IdeaPromotedTarget {
  target: 'foundation' | 'snowflake' | 'beat_board' | 'screenplay_scene' | 'mind_map' | string;
  id?: string;
  label?: string;
  created_at?: string;
}

export interface IdeaItem {
  id: string;
  project_id: string | null;
  title: string;
  category: string;
  content: string;
  tags: string;
  is_favorite: boolean;
  converted_project_id: string | null;
  status: string;
  tags_json: string;
  sort_order: number;
  promoted_target_json: string;
  language_tag: 'english' | 'tenglish' | 'telugu' | 'mixed' | string;
  heat_rating: number;
  is_pinned: boolean;
  attachments_json: string;
  promoted_targets_json: string;
  variant_of_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface StoryFoundation {
  id: string;
  project_id: string;
  core_idea: string;
  premise: string;
  logline: string;
  theme: string;
  central_conflict: string;
  story_question: string;
  genre: string;
  target_audience: string;
  tone: string;
  emotional_experience: string;
  beginning: string;
  middle: string;
  ending: string;
  synopsis: string;
  full_summary: string;
  stakes: string;
  ending_vision: string;
  rich_json: string;
  updated_at: string;
}

export interface SnowflakeStage {
  id: string;
  project_id: string;
  stage_number: number;
  title: string;
  content: string;
  notes: string;
  is_completed: boolean;
  content_json: string;
  status: 'not_started' | 'draft' | 'locked' | string;
  updated_at: string;
}

export interface CharacterItem {
  id: string;
  project_id: string;
  name: string;
  age: string;
  role: string;
  personality: string;
  strengths: string;
  weaknesses: string;
  motivation: string;
  goals: string;
  fears: string;
  internal_conflict: string;
  external_conflict: string;
  backstory: string;
  character_arc: string;
  relationships_summary: string;
  dialogue_style: string;
  appearance: string;
  reference_image_path: string;
  notes: string;
  color: string;
  sort_order: number;
  archetype: string;
  avatar_drive_id: string;
  want: string;
  need: string;
  fatal_flaw: string;
  arc_start: string;
  arc_end: string;
  arc_score: number;
  bio_tiptap_json: string;
  aliases_json: string;
  graph_x: number;
  graph_y: number;
  updated_at: string;
}

export interface CharacterRelationship {
  id: string;
  project_id: string;
  source_character_id: string;
  target_character_id: string;
  relationship_type: string;
  description: string;
  notes: string;
  bond_type: string;
  label: string;
  tension_level: number;
}

export interface WorldItem {
  id: string;
  project_id: string;
  item_type: string;
  name: string;
  time_period: string;
  description: string;
  world_rules: string;
  cultural_details: string;
  background_info: string;
  reference_image_path: string;
  notes: string;
  summary: string;
  tags_json: string;
  content_tiptap_json: string;
  drive_ref_ids_json: string;
  updated_at: string;
}

export interface PlotColumn {
  id: string;
  project_id: string;
  column_key: string;
  title: string;
  sort_order: number;
}

export interface PlotThread {
  id: string;
  project_id: string;
  title: string;
  thread_type: string;
  color: string;
  sort_order: number;
  character_id: string | null;
  notes: string;
}

export interface PlotBeat {
  id: string;
  project_id: string;
  thread_id: string;
  column_key: string;
  sort_order: number;
  title: string;
  summary: string;
  status: string;
  target_seconds: number;
  linked_scene_id: string | null;
  linked_character_ids_json: string;
  linked_location_id: string | null;
  updated_at: string;
}

export interface PlotMatrixData {
  columns: PlotColumn[];
  threads: PlotThread[];
  beats: PlotBeat[];
}

export interface StoryEntitiesFeed {
  characters: Array<{
    id: string;
    name: string;
    role: string;
    archetype: string;
    want: string;
    dialogue_style: string;
    color: string;
    reference_image_path: string;
  }>;
  locations: Array<{
    id: string;
    name: string;
    item_type: string;
    summary: string;
    time_period: string;
    description: string;
  }>;
  world_entries: Array<{
    id: string;
    name: string;
    item_type: string;
    summary: string;
    tags_json: string;
    description: string;
  }>;
  ideas: Array<{
    id: string;
    title: string;
    category: string;
    status: string;
    tags: string;
  }>;
  beats: Array<{
    id: string;
    title: string;
    column_key: string;
    thread_id: string;
    linked_scene_id: string | null;
  }>;
  scenes: Array<{
    id: string;
    scene_number: number;
    slugline: string;
    status: string;
  }>;
}

export interface BacklinksResponse {
  entity_type: string;
  entity_id: string;
  entity_name: string;
  total_count: number;
  counts: {
    foundation: number;
    snowflake: number;
    characters: number;
    world: number;
    beats: number;
    scenes: number;
  };
  items: Array<{
    source_type: string;
    source_id: string;
    title: string;
    excerpt: string;
    tab: string;
  }>;
}

export interface StorylineItem {
  id: string;
  project_id: string;
  plot_type: string;
  title: string;
  summary: string;
  conflicts: string;
  turning_points: string;
  reveals: string;
  twists: string;
  climax: string;
  resolution: string;
  character_id: string | null;
  linked_scene_ids: string;
  color: string;
  updated_at: string;
}

export interface MindMapNodeData {
  id: string;
  mind_map_id?: string;
  category: string;
  label: string;
  description: string;
  notes: string;
  color: string;
  pos_x: number;
  pos_y: number;
  linked_entity_type: string;
  linked_entity_id: string;
}

export interface MindMapEdgeData {
  id: string;
  mind_map_id?: string;
  source_node_id: string;
  target_node_id: string;
  label: string;
}

export interface MindMapItem {
  id: string;
  project_id: string;
  title: string;
  description: string;
  viewport_x: number;
  viewport_y: number;
  viewport_zoom: number;
  updated_at: string;
  nodes: MindMapNodeData[];
  edges: MindMapEdgeData[];
}

export interface ActItem {
  id: string;
  project_id: string;
  title: string;
  description: string;
  target_pct?: number;
  color?: string;
  sort_order: number;
}

export interface SequenceItem {
  id: string;
  project_id: string;
  act_id: string;
  title: string;
  description: string;
  goal?: string;
  color?: string;
  sort_order: number;
}

export interface BeatItem {
  id: string;
  project_id: string;
  act_id: string;
  sequence_id: string | null;
  thread_id?: string | null;
  beat_type?: string;
  title: string;
  description: string;
  characters_involved: string;
  story_purpose: string;
  emotional_tone: string;
  tension_level?: number;
  value_shift?: string;
  conflict: string;
  important_visual: string;
  int_ext?: string;
  time_of_day?: string;
  location_id?: string | null;
  location_label?: string;
  character_ids_json?: string;
  estimated_duration_sec: number;
  notes: string;
  status: string;
  color: string;
  tags: string;
  tags_json?: string;
  sort_order: number;
  linked_scene_id: string | null;
  updated_at: string;
}

export interface BeatSceneSummary {
  id: string;
  scene_number: number;
  slugline: string;
  status: string;
  sort_order: number;
}

export interface BeatBoardData {
  acts: ActItem[];
  sequences: SequenceItem[];
  threads: PlotThread[];
  beats: BeatItem[];
  scenes_summary?: BeatSceneSummary[];
  scene_order_mismatch?: boolean;
  out_of_order_scene_ids?: string[];
  project_target_duration_sec?: number;
  workspace_status?: {
    connected: boolean;
    linked: boolean;
    link?: {
      id: string;
      google_resource_id: string;
      google_url: string;
      title: string;
      sync_status: string;
      last_synced_at: string | null;
    } | null;
  };
}

export type ScreenplayElementType =
  | 'scene_heading'
  | 'action'
  | 'character'
  | 'dialogue'
  | 'parenthetical'
  | 'transition'
  | 'vo'
  | 'os';

export interface SceneElementItem {
  id?: string;
  scene_id?: string;
  element_type: ScreenplayElementType;
  content: string;
  extension?: string;
  dual_group?: string | null;
  character_id?: string | null;
  sort_order?: number;
  audio_start_ms?: number | null;
  audio_end_ms?: number | null;
}

export interface SceneItem {
  id: string;
  project_id: string;
  scene_number: number;
  scene_title?: string;
  slugline: string;
  int_ext: string;
  location_text: string;
  time_of_day: string;
  act_label: string;
  sequence_label: string;
  chapter_label: string;
  description: string;
  notes: string;
  status: string;
  estimated_duration_sec: number;
  beat_target_seconds?: number;
  script_pace_seconds?: number;
  linked_shots_count?: number;
  tags: string;
  tiptap_json?: string;
  sort_order: number;
  beat_id: string | null;
  location_id: string | null;
  elements: SceneElementItem[];
  updated_at: string;
}

export interface CharacterTrackerRow {
  name: string;
  cue_count: number;
  dialogue_cues: number;
  scene_count: number;
  word_count: number;
  story_lab_character_id: string | null;
  story_lab_name: string | null;
  status: 'linked' | 'story_lab_only' | 'unlinked' | string;
}

export interface ScreenplaySnapshotItem {
  id: string;
  project_id: string;
  scene_id: string | null;
  label: string;
  fountain_text: string;
  tiptap_json: string;
  created_at: string;
}

export interface AudioTrackItem {
  id: string;
  project_id: string;
  title: string;
  role: string;
  scene_id: string | null;
  file_path: string;
  original_filename: string;
  mime_type: string;
  duration_ms: number;
  duration_sec: number;
  sample_rate: number;
  channels: number;
  codec: string;
  file_size_bytes: number;
  bpm: number | null;
  lufs_integrated: number | null;
  true_peak_db: number | null;
  peaks_json: string;
  beats_json: string;
  onsets_json: string;
  silences_json: string;
  transcript_json: string;
  source_type: string;
  notes: string;
  is_primary: boolean;
  created_at: string;
}

export interface AudioMarkerItem {
  id: string;
  project_id: string;
  audio_track_id: string;
  kind: string;
  timestamp_ms: number;
  end_ms: number | null;
  title: string;
  description: string;
  category: string;
  color: string;
  scene_id: string | null;
  linked_line_ref: string | null;
  shot_id: string | null;
  sort_order: number;
  notes: string;
}

export interface ScreenplayAudioLockItem {
  id: string;
  project_id: string;
  track_id: string;
  scene_id: string;
  line_ref: string;
  character_name: string;
  line_text: string;
  start_sec: number;
  end_sec: number;
  marker_id: string | null;
  created_at: string;
}

export interface AudioCapabilities {
  ffmpeg: boolean;
  ffprobe: boolean;
  librosa: boolean;
  faster_whisper: boolean;
}

export interface SpottingDialogueLine {
  scene_id: string;
  scene_number: number;
  scene_title: string;
  slugline: string;
  line_ref: string;
  element_id: string;
  character: string;
  extension: string;
  text: string;
  word_count: number;
  est_sec: number;
  lock: ScreenplayAudioLockItem | null;
}

export interface SpottingCueItem {
  scene_id: string;
  scene_number: number;
  scene_title: string;
  slugline: string;
  line_ref: string;
  cue_type: string;
  text: string;
  lock: ScreenplayAudioLockItem | null;
}

export interface SpottingQueueData {
  dialogue_lines: SpottingDialogueLine[];
  cues: SpottingCueItem[];
}

export interface AudioSectionItem {
  id: string;
  project_id: string;
  audio_track_id: string;
  title: string;
  start_ms: number;
  end_ms: number;
  description: string;
  color: string;
  sort_order: number;
}

export interface TimelineSequenceItem {
  id: string;
  project_id: string;
  name: string;
  fps: number;
  target_duration_sec: number;
  overlap_mode: 'push' | 'ripple' | 'stack' | string;
  snap_enabled: boolean;
  is_active: boolean;
  created_at: string;
}

export interface TimelineMarkerItem {
  id: string;
  project_id: string;
  sequence_id: string;
  timestamp_ms: number;
  label: string;
  color: string;
  notes: string;
}

export interface TimelineTrackItem {
  id: string;
  project_id: string;
  sequence_id: string | null;
  key: string;
  name: string;
  track_type: string;
  track_kind: string;
  color: string;
  is_muted: boolean;
  is_solo: boolean;
  is_locked: boolean;
  is_hidden: boolean;
  volume: number;
  sort_order: number;
}

export interface TimelineElementItem {
  id: string;
  project_id: string;
  sequence_id: string | null;
  track_id: string;
  title: string;
  element_type: string;
  start_ms: number;
  end_ms: number;
  source_in_ms: number;
  source_out_ms: number | null;
  color: string;
  notes: string;
  scene_id: string | null;
  shot_id: string | null;
  audio_section_id: string | null;
  audio_marker_id: string | null;
  linked_entity_type: string | null;
  linked_entity_id: string | null;
  source_snapshot_duration_ms: number | null;
  opacity: number;
  gain: number;
  locked: boolean;
}

export interface StudioBinItem {
  id: string;
  entity_type: string;
  title: string;
  subtitle: string;
  duration_ms: number;
  color: string;
  placed_count: number;
  scene_id?: string | null;
  shot_id?: string | null;
  track_id?: string;
  scene_number?: number;
  audio_track_id?: string;
  source_in_ms?: number;
  source_out_ms?: number;
  reference_image_path?: string;
  image_path?: string;
  sketch_data_url?: string;
  peaks_json?: string;
  file_path?: string;
  locked_audio?: boolean;
}

export interface StudioBinData {
  scenes: StudioBinItem[];
  beats: StudioBinItem[];
  shots: StudioBinItem[];
  boards: StudioBinItem[];
  audio: StudioBinItem[];
  dialogue: StudioBinItem[];
}

export interface ShotItem {
  id: string;
  project_id: string;
  scene_id: string | null;
  shot_number: string;
  scene_number_label: string;
  title: string;
  description: string;
  start_timestamp: string;
  end_timestamp: string;
  estimated_duration_sec: number;
  shot_size: string;
  camera_angle: string;
  camera_movement: string;
  lens_info: string;
  subject: string;
  character_id: string | null;
  character_name: string;
  location_id: string | null;
  location_name: string;
  action: string;
  composition: string;
  lighting: string;
  props: string;
  vfx: string;
  transition: string;
  audio_cue: string;
  audio_marker_id: string | null;
  difficulty: string;
  priority: string;
  status: string;
  reference_image_path: string;
  notes: string;
  sort_order: number;
  updated_at: string;
  // Milestone 6 Shot List v2 cinematography & on-set fields
  shot_code: string;
  setup_group: string;
  shoot_day: string;
  aspect_ratio: string;
  fps: number;
  camera_support: string;
  lighting_mood: string;
  vfx_required: boolean;
  vfx_notes: string;
  audio_cue_note: string;
  gear_tags_json: string;
  takes_json: string;
  blocking_diagram_json: string;
  character_ids_json: string;
  // Enriched joined fields
  storyboard_panel_id: string | null;
  storyboard_thumbnail_url: string;
  scene_title: string;
  scene_target_seconds: number;
  character_names: string[];
  audio_marker_label: string;
  framing_mismatch_hint: string;
}

export interface StoryboardPanelItem {
  id: string;
  project_id: string;
  shot_id: string | null;
  scene_id: string | null;
  asset_id: string | null;
  panel_number: number;
  shot_number_label: string;
  scene_number_label: string;
  title: string;
  description: string;
  camera_movement: string;
  audio_or_dialogue_cue: string;
  image_path: string;
  sketch_data_url: string;
  sort_order: number;
  aspect_ratio_override: string;
  duration_sec: number;
  artwork_path: string;
  reference_image_path: string;
  reference_opacity: number;
  sketch_vector_json: string;
  action_notes: string;
  dialogue_snippet: string;
  sfx_notes: string;
  camera_note: string;
  transition_out: string;
  status: string;
  version_history_json: string;
  updated_at: string;
  shot_code: string;
  shot_size: string;
  camera_angle: string;
  movement: string;
  lens_mm: string;
  fps: number;
  is_shot_linked: boolean;
  scene_title: string;
  artwork_url: string;
  reference_image_url: string;
  effective_aspect_ratio: string;
}

export interface TaskChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface ProductionTaskItem {
  id: string;
  project_id: string;
  title: string;
  description: string;
  department: string;
  priority: string;
  status: string;
  start_date: string;
  due_date: string;
  scene_id: string | null;
  shot_id: string | null;
  asset_id: string | null;
  assignee_name: string;
  notes: string;
  sort_order: number;
  scheduled_start_iso: string;
  scheduled_end_iso: string;
  is_all_day: boolean;
  checklist_json: string;
  estimated_cost: number | null;
  actual_cost: number | null;
  currency: string;
  is_gear_or_prop: boolean;
  tags_json: string;
  linked_entity_type: string | null;
  linked_entity_id: string | null;
  linked_entity_label: string;
  google_task_id: string;
  google_calendar_event_id: string;
  last_synced_at: string;
  updated_at: string;
}

export interface ShootBlockItem {
  id: string;
  project_id: string;
  title: string;
  shoot_date: string;
  call_time: string;
  wrap_time: string;
  location_id: string | null;
  location_label: string;
  linked_scene_ids_json: string;
  linked_shot_ids_json: string;
  crew_notes: string;
  weather_or_backup_plan: string;
  google_calendar_event_id: string;
  sort_order: number;
  updated_at: string;
}

export interface ProductionTelemetry {
  total_tasks: number;
  completed_tasks: number;
  completion_pct: number;
  overdue_count: number;
  due_soon_count: number;
  blocked_count: number;
  gear_total: number;
  gear_ready: number;
  checklist_total: number;
  checklist_done: number;
  checklist_pct: number;
  budget_estimated_inr: number;
  budget_actual_inr: number;
  budget_variance_inr: number;
  status_counts: Array<{ status: string; count: number }>;
  department_breakdown: Array<{
    department: string;
    total: number;
    completed: number;
    remaining: number;
    in_progress: number;
    review: number;
    not_started: number;
    on_hold: number;
    overdue: number;
    estimated_cost: number;
    actual_cost: number;
    completion_pct: number;
  }>;
  shoot_blocks_count: number;
  scheduled_shots_count: number;
  total_shots_count: number;
  shoot_coverage_pct: number;
  unscheduled_critical_tasks: Array<{ id: string; title: string; department: string; priority: string }>;
}

export interface AssetLinkItem {
  id: string;
  asset_id: string;
  linked_entity_type: string;
  linked_entity_id: string;
}

export interface AssetEntityLinkItem {
  id: string;
  project_id: string;
  asset_id: string;
  entity_type: string;
  entity_id: string;
  entity_label: string;
  role: string;
}

export interface AssetFolderItem {
  id: string;
  project_id: string;
  name: string;
  parent_folder_id: string | null;
  color: string;
  sort_order: number;
  asset_count: number;
}

export interface AssetMetadata {
  width?: number;
  height?: number;
  duration_sec?: number;
  fps?: number;
  has_alpha?: boolean;
  dominant_colors?: string[];
  lut_title?: string;
  lut_size?: string;
  font_family_guess?: string;
  drive_file_id?: string;
  drive_view_url?: string;
}

export interface AssetItem {
  id: string;
  project_id: string;
  title: string;
  filename: string;
  stored_path: string;
  folder: string;
  category: string;
  mime_type: string;
  file_size_bytes: number;
  tags: string;
  description: string;
  source_type: string;
  folder_id: string | null;
  thumbnail_path: string;
  sha256_hash: string;
  metadata_json: string;
  tags_json: string;
  notes: string;
  is_starred: boolean;
  version_group_id: string;
  version_number: number;
  drive_file_id: string;
  drive_view_url: string;
  created_at: string;
  links: AssetLinkItem[];
  backlinks: AssetEntityLinkItem[];
  file_url: string;
  thumb_url: string;
  duplicate_of_id?: string | null;
}

export interface AISuggestionItem {
  id: string;
  project_id: string;
  provider_name: string;
  model_name: string;
  feature_area: string;
  prompt_summary: string;
  target_entity_type: string;
  target_entity_id: string;
  original_excerpt: string;
  suggested_content: string;
  facts_used: string;
  status: 'pending' | 'accepted' | 'rejected';
  created_at: string;
}

export interface AppSettings {
  theme: 'dark' | 'light';
  palette?: string;
  font_pairing?: string;
  autosave_enabled: boolean;
  autosave_delay_ms: number;
  default_language: string;
  screenplay_font_size_px?: number;
  default_paper_size?: 'A4' | 'Letter';
  default_currency?: 'INR' | 'USD' | 'EUR';
  default_timezone?: string;
  reduced_motion_override?: boolean;
  ai_confirm_before_writes?: boolean;
  ai: {
    enabled: boolean;
    provider: 'none' | 'gemini' | 'openai_compatible' | 'ollama';
    gemini_api_key_masked: string;
    has_gemini_key: boolean;
    gemini_model: string;
    openai_base_url: string;
    openai_api_key_masked: string;
    has_openai_key: boolean;
    openai_model: string;
    ollama_base_url: string;
    ollama_model: string;
    model_name?: string;
    base_url?: string;
    has_api_key?: boolean;
    api_key_masked?: string;
    temperature?: number;
    max_context_tokens?: number;
  };
}

export interface AITestResult {
  ok: boolean;
  provider: string;
  model: string;
  latency_ms: number;
  error: string | null;
  detail?: string;
  models?: string[];
}

export interface SystemDiagnosticsReport {
  sqlite: {
    db_path: string;
    db_size_bytes: number;
    journal_mode: string;
    alembic_revision: string;
    project_count: number;
  };
  storage: {
    data_root: string;
    total_projects_bytes: number;
    projects: Array<{
      project_id: string;
      title: string;
      slug: string;
      total_bytes: number;
      folders: Record<string, number>;
    }>;
  };
  capabilities: Array<{
    key: string;
    label: string;
    ready: boolean;
    optional: boolean;
    impact: string;
  }>;
}

export interface GlobalSearchResult {
  type: string;
  module: ModuleId;
  project_id: string | null;
  id: string;
  title: string;
  subtitle: string;
}

export type AICopilotModeId =
  | 'story_doctor'
  | 'dialogue_punchup'
  | 'cinematography'
  | 'pacing_audio'
  | 'workspace_ops'
  | 'general';

export interface AIContextScope {
  scene_ids: string[];
  character_ids: string[];
  beat_ids: string[];
  shot_ids: string[];
  audio_track_ids: string[];
  include_foundation: boolean;
  include_workspace_links: boolean;
  excerpt: string;
  mode?: AICopilotModeId;
  user_prompt?: string;
}

export interface AIContextEntitiesCatalog {
  scenes: Array<{ id: string; label: string; slugline: string; status: string; duration_sec: number }>;
  characters: Array<{ id: string; label: string; role: string; archetype: string }>;
  beats: Array<{ id: string; label: string; beat_type: string; status: string }>;
  shots: Array<{ id: string; label: string; shot_size: string; lens: string; duration_sec: number }>;
  audio_tracks: Array<{ id: string; label: string; role: string; duration_sec: number }>;
  workspace_links: Array<{ id: string; entity_type: string; title: string; google_resource_id: string; google_url: string }>;
}

export interface AIStarterPrompt {
  mode: AICopilotModeId;
  title: string;
  prompt: string;
}

export interface AIContextPreview {
  project_id: string;
  project_title: string;
  verified_facts_markdown: string;
  facts_summary: string;
  estimated_tokens: number;
  copyable_prompt: string;
  entities: AIContextEntitiesCatalog;
  starter_prompts: AIStarterPrompt[];
}

export interface AILocalAuditFinding {
  id: string;
  severity: 'warning' | 'info' | 'action';
  module: string;
  route: ModuleId;
  entity_id: string;
  title: string;
  detail: string;
  suggested_task: {
    title: string;
    department: string;
    priority: string;
    description: string;
    linked_entity_type: string;
    linked_entity_id: string;
    linked_entity_label: string;
  } | null;
}

export interface AILocalAuditReport {
  project_id: string;
  project_title: string;
  finding_count: number;
  warnings_count: number;
  findings: AILocalAuditFinding[];
  summary_markdown: string;
  saved_message?: AIMessageItem;
}

export interface AIThreadItem {
  id: string;
  project_id: string;
  title: string;
  mode: AICopilotModeId;
  pinned_context: Partial<AIContextScope>;
  provider_override: string;
  is_archived: boolean;
  message_count: number;
  last_message_preview: string;
  created_at: string;
  updated_at: string;
}

export interface AIStagingActionItem {
  id: string;
  project_id?: string;
  thread_id?: string | null;
  message_id?: string | null;
  legacy_suggestion_id?: string | null;
  kind?: 'staging';
  action_type: 'idea_vault' | 'beat_board' | 'screenplay_scene_diff' | 'shot_list' | 'production_task' | 'project_note' | string;
  title: string;
  target_entity_type: string;
  target_entity_id: string;
  original_text: string;
  proposed_text: string;
  payload?: Record<string, unknown>;
  rationale: string;
  status: 'pending' | 'applied' | 'rejected' | string;
  applied_entity_id?: string;
  applied_snapshot_id?: string;
  created_at?: string;
}

export interface AIMessageItem {
  id: string;
  thread_id: string;
  project_id: string;
  role: 'user' | 'assistant' | 'tool' | 'system_audit';
  content_markdown: string;
  verified_facts: Record<string, unknown>;
  proposed_actions: Array<Record<string, unknown>>;
  provider_used: string;
  model_used: string;
  usage: Record<string, unknown>;
  created_at: string;
}

export interface WorkspaceToolSchemaParam {
  type?: string;
  description?: string;
  enum?: string[];
  default?: unknown;
}

export interface WorkspaceToolSchema {
  name: string;
  service: string;
  description: string;
  requires_confirmation: boolean;
  confirmation_reason: string;
  parameters: {
    type: string;
    properties: Record<string, WorkspaceToolSchemaParam>;
    required?: string[];
  };
}

export interface WorkspaceToolLogItem {
  id: string;
  project_id: string | null;
  thread_id: string | null;
  tool_name: string;
  service: string;
  arguments: Record<string, unknown>;
  confirmed: boolean;
  ok: boolean;
  summary: string;
  result: Record<string, unknown>;
  created_at: string;
}

export interface ExportRecordItem {
  id: string;
  project_id: string;
  artifact_type: string;
  format: string;
  filename: string;
  relative_path: string;
  file_size_bytes: number;
  sha256_hash: string;
  options: Record<string, unknown>;
  drive_file_id: string | null;
  created_at: string;
}

export interface ExportPreflightWarning {
  id: string;
  severity: 'warning' | 'info' | string;
  route: ModuleId;
  label: string;
}

export interface ExportPreflightReport {
  project_id: string;
  project_title: string;
  telugu_detected: boolean;
  ffmpeg_available: boolean;
  readiness_score: number;
  counts: {
    story_bible: number;
    characters: number;
    world_items: number;
    mind_maps: number;
    beats: number;
    scenes: number;
    shots: number;
    storyboards: number;
    audio_tracks: number;
    timeline_sequences: number;
    tasks: number;
    shoot_blocks: number;
    assets: number;
  };
  warnings: ExportPreflightWarning[];
  backup_estimate: {
    db_estimate_bytes: number;
    media_bytes: Record<string, number>;
    full_backup_estimate_bytes: number;
    metadata_backup_estimate_bytes: number;
    last_backup_at: string | null;
  };
  workspace_links: {
    connected: boolean;
    account_email: string;
    drive_folder: { linked: boolean; title: string; url: string; sync_status: string };
    story_bible_doc: { linked: boolean; title: string; url: string; sync_status: string };
    screenplay_doc: { linked: boolean; title: string; url: string; sync_status: string };
    shots_sheet: { linked: boolean; title: string; url: string; sync_status: string };
    tasks_list: { linked: boolean; title: string; url: string; sync_status: string };
    calendar_blocks: { linked: boolean; title: string; url: string; sync_status: string };
  };
}

export interface RestoreInspectReport {
  valid: boolean;
  restore_token: string;
  source_title: string;
  source_slug: string;
  exported_at: string;
  schema_version: number;
  backup_mode: string;
  record_counts: Record<string, number>;
  media_file_count: number;
  total_size_bytes: number;
  media_size_bytes: number;
  checksum_verified: boolean;
  warnings: string[];
}
