import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, BookOpen, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clapperboard, Clock3, Download, Film, FolderOpen, ImagePlus, LoaderCircle, Pause, Play, Plus, RefreshCw, Save, Search, Settings2, Sparkles, Square, Trash2, Upload, Video, X } from "lucide-react";
import { api, apiPatch, ApiTimeoutError, downloadText } from "./api";
import { parseEpisodeDuration, parseEpisodeDurationParts, splitEpisodeDuration, type EpisodeDurationParts } from "./episodeDuration";
import { localText, useUiLanguage, type UiLanguage } from "./i18n";
import type { Project } from "./model";
import SeriesWorkspace from "./SeriesWorkspace";
import VideoLibrary from "./VideoLibrary";
import "./ProductionStudio.css";

type Dialogue = { speaker:string; text:string; language:string; voiceover:boolean };
type ContractIssue = {severity:"error"|"warning";code:string;message:string;suggestion?:string;suggested_split_count?:number};
type PromptQualityIssue = ContractIssue&{repair_instruction?:string;repairable?:boolean};
type PromptQuality = {status:"unreviewed"|"passed"|"failed";attempts:number;issues:PromptQualityIssue[];repairs:string[];prompt_sha256:string;checked_at?:number|null};
type SourceRefs = {scene_ids:string[];paragraph_ids:string[];dialogue_ids:string[];event_ids:string[]};
type ContinuityPosition = {character:string;position:string;facing:string;movement_direction:string;eyeline_target:string;eyeline_direction:string};
type ContinuityState = {opening_state:string;ending_state:string;positions_start:ContinuityPosition[];positions_end:ContinuityPosition[];prop_holders_start:{prop:string;holder:string}[];prop_holders_end:{prop:string;holder:string}[];mmh3_eligible:boolean};
type ShotContract = {role:string;shot_size:string;opening_composition:string;ending_composition:string;camera_axis:string;allow_axis_cross:boolean;edit_reason:string;relation_previous:string;preserve_from_previous:string;must_change:string};
type DeviceViewMode = "auto"|"performance"|"screen"|"front_camera"|"phone_to_ear"|"remote_panel";
type CardKind = "characters"|"wardrobe"|"props"|"environments"|"voices"|"styles";
type SelectableCardKind = Exclude<CardKind,"styles">;
type OverviewCardKind = "characters"|"wardrobe"|"props"|"environments";
type ProductionCard = {
  id:string; name:string; description:string; notes:string; asset_ids:string[]; locked:boolean;
  subject_id?:string|null; owner_card_id?:string|null; character_card_id?:string|null;
  voice_card_id?:string|null; voice_id:string; language:string; pace:string; image_analysis:string; image_generation_prompt?:string;
};
type CardLibrary = Record<CardKind,ProductionCard[]>;
type Episode = { id:string; index:number; title:string; logline:string; story:string; character_card_ids:string[]; returning_character_card_ids:string[]; continuity_notes:string };
type CardCollection = { id:string; name:string; card_count:number; counts?:Partial<Record<CardKind,number>>; overview_count?:number; has_series_voice_style?:boolean; updated_at:number };
type CardCollectionDetail = { id:string; name:string; cards:CardLibrary; series_voice_style:string; overview_asset_ids:Record<OverviewCardKind,string|null>; updated_at:number };
type VideoWorkflow = {id:string;name:string;description:string;builtin:boolean;modes:string[];created_at:number};
type Segment = {
  id:string; index:number; title:string; story:string; setting:string; action:string;
  ending:string; duration:number; duration_reason:string; continue_previous?:boolean; dialogue:Dialogue[];
  image_prompt:string; project_id?:string|null; status:string; stale_reasons?:string[];
  image_run_id?:string|null; image_run_ids?:string[]; image_asset_id?:string|null; keyframe_asset_ids?:string[];
  prompt_direction?:string; video_prompt?:string; video_prompt_source?:"local_ai"|"compiled"|"";
  prompt_seconds?:number|null; prompt_updated_at?:number|null; prepare_seconds?:number|null;
  prompt_quality?:PromptQuality;
  workflow_profile_id?:string;
  device_view?:DeviceViewMode;
  selected_video_run_id?:string|null; last_video_run_id?:string|null;
  card_selection?:Record<SelectableCardKind,string[]>; card_selection_source?:"local_ai"|"heuristic";
  source_refs?:SourceRefs; continuity_state?:ContinuityState; shot_contract?:ShotContract;
  coverage_issues?:ContractIssue[]; continuity_issues?:ContractIssue[]; preflight_issues?:ContractIssue[]; mmh3_allowed?:boolean;
  ending_continuity_asset_id?:string|null;
};
type Production = {
  id:string; title:string; language:"zh-CN"|"zh-TW"|"en"|"ja"; brief:string; style_bible:string; character_bible:string; updated_at:number;
  prompt_version:"classic"|"continuity_director"|"storyboard_narrative";
  continuity_notes:string; series_voice_style:string; source_project_id:string; source_mode?:string; planner?:string|null; auto_merge:boolean; auto_continue_previous:boolean; auto_prompt_repair:boolean; auto_quality_review:boolean; task_state:"active"|"paused"; automation?:ProductionAutomation;
  planner_warning?:string|null; cards:CardLibrary; segments:Segment[];
  visual_style_preset:string; visual_style_custom:string; narrative_style:string; narrative_style_custom:string; narrative_notes:string;
  episode_count:number; episode_minutes:number; current_episode:number; episodes:Episode[];
  episode_planner?:string|null; episode_planner_warning?:string|null;
  card_planner?:string|null; card_planner_warning?:string|null; card_plan_source_hash?:string|null;
  card_collection_id?:string|null; card_collection_name:string;
  overview_asset_ids:Record<OverviewCardKind,string|null>;
  video_aspect_ratio:string; video_resolution:string; video_quality:"fast"|"detailed"|"lora8"; video_steps:"auto"|4|8|16;
  auto_keyframes_enabled:boolean; auto_keyframe_model:string;
  timings:{episode_plan_seconds?:number|null;storyboard_plan_seconds?:number|null;merge_seconds?:number|null};
  coverage_report?:{status:"ok"|"error";issues:ContractIssue[];counts:{scenes:number;paragraphs:number;dialogue:number;events:number}};
  continuity_report?:{status:"ok"|"warning"|"error";issues:(ContractIssue&{segment_index?:number})[]};
  preflight_report?:{status:"ok"|"warning"|"error";issues:(ContractIssue&{segment_index?:number})[];checked_clips:number};
};
type ProductionPage = "projects"|"series"|"videos"|"cardsets"|"script"|"assets"|"episodes"|"storyboard"|"output"|"settings";
type Summary = { id:string; title:string; segment_count:number; ready_count:number; updated_at:number; episode_count?:number;current_episode?:number };
type ReviewFrames = {status:"extracting"|"ready";first_url:string;middle_url:string;last_url:string;metrics?:Record<string,unknown>|null};
type QualityReview = {status:"legacy"|"unreviewed"|"pending"|"reviewing"|"passed"|"warning"|"failed"|"manual_review";required:boolean;accepted:boolean;summary:string;issues:(ContractIssue&{confidence?:number;frame?:string;repair_instruction?:string})[];repair_direction?:string;reviewed_at?:number|null;visual_error?:string|null;overridden_at?:number|null;override_note?:string|null;legacy_take?:boolean};
type BoundaryReview = {previous_segment_id:string;segment_id:string;previous_last_url:string;next_first_url:string;previous_middle_url:string;next_middle_url:string;frames_ready:boolean;planned_cast:{previous_end:string[];next_start:string[]};metrics:{brightness_delta?:number|null;temperature_delta?:number|null;histogram_delta?:number|null};issues:ContractIssue[];status:"ok"|"warning"|"error"};
type ProductionVideoJob = { id:string; status:string; stage?:string; error?:string|null; operation?:string; seed?:number|null; duration?:number|null; new_seconds?:number|null; created_at?:number; elapsed_seconds?:number|null;server_execution_seconds?:number|null;output_folder?:string|null;width?:number; height?:number; video_url?:string|null; scene_video_url?:string|null;review_frames?:ReviewFrames;quality_review?:QualityReview;can_continue?:boolean;continuation_source?:string|null };
type AutomationBlockedSegment = {segment_id:string;index:number;title:string;stage:"prompts"|"videos";reason:string;blocked_at?:number|null};
type ProductionAutomation = {status:"idle"|"running"|"retrying"|"paused"|"needs_attention"|"completed";stage:string;stage_detail?:string;merge:boolean;review?:boolean;regenerate_all?:boolean;regenerate_prompt_ids?:string[];current_segment_id?:string|null;current_index:number;completed:number;total:number;attempt:number;run_id?:string|null;last_error?:string;blocked_segments?:AutomationBlockedSegment[];started_at?:number|null;updated_at?:number|null;finished_at?:number|null};
type ProductionQualityBatch = {status:"running"|"completed"|"failed";legacy_only:boolean;target_count?:number|null;reviewed_count:number;failed_count:number;started_at?:number|null;finished_at?:number|null;error?:string|null};
type ProductionOutputRow = { segment_id:string; index:number; title:string; project_id?:string|null; project_status:string; candidates:ProductionVideoJob[]; selected?:ProductionVideoJob|null; selection:"manual"|"latest";boundary?:BoundaryReview|null;legacy_upgrade?:boolean };
type ProductionOutputs = { production_id:string; auto_merge:boolean; automation?:ProductionAutomation;quality_batch?:ProductionQualityBatch|null; segments:ProductionOutputRow[]; selected_run_ids:string[]; all_ready:boolean; quality_ready:boolean; quality_pending_count:number;manual_quality_pending_count:number;legacy_upgrade_count:number;legacy_unreviewed_count:number;blocking_stale_count:number; ready_count:number; segment_count:number; signature?:string|null; estimated_seconds:number; active_jobs:number; uncertain_jobs:number; timings:{episode_plan_seconds?:number|null;storyboard_plan_seconds?:number|null;prompt_generation_seconds?:number|null;video_generation_seconds?:number|null;video_wall_seconds?:number|null;merge_seconds?:number|null};final_ready:boolean; final_url?:string|null; download_url?:string|null; file_path?:string|null; folder_path?:string|null };

export const segmentNeedsVideoPrompt=(segment:Segment)=>
  !segment.video_prompt?.trim()||segment.status!=="ready"||!segment.project_id||!!segment.stale_reasons?.length;
export const segmentHasCompletedVideo=(segment:Segment,outputs:ProductionOutputs|null|undefined)=>{
  if(segment.status!=="ready"||!!segment.stale_reasons?.length)return false;
  const selected=outputs?.segments.find(row=>row.segment_id===segment.id)?.selected;
  if(!selected)return false;
  return !segment.prompt_updated_at||!selected.created_at||selected.created_at>=segment.prompt_updated_at;
};
export const videoPromptTargets=(segments:Segment[],force=false)=>
  force?segments:segments.filter(segmentNeedsVideoPrompt);
export const videoRenderTargets=(segments:Segment[],outputs:ProductionOutputs|null|undefined,force=false)=>
  force?segments:segments.filter(segment=>!segmentHasCompletedVideo(segment,outputs));
export const productionNeedsEpisodeContinuation=(
  value:Pick<Production,"segments">|null|undefined,
  outputs:ProductionOutputs|null|undefined,
)=>{
  const segments=value?.segments||[];
  if(!segments.length)return false;
  return videoPromptTargets(segments).length>0||videoRenderTargets(segments,outputs).length>0||!outputs?.final_ready;
};
export const selectedClipTargets=(segments:Segment[],selectedIds:Iterable<string>)=>{
  const selected=new Set(selectedIds);
  return segments.filter(segment=>selected.has(segment.id));
};
export const qualityAcceptanceTargets=(outputs:ProductionOutputs|null|undefined)=>
  outputs?.segments.flatMap(row=>{
    const take=row.candidates.find(job=>
      job.status==="succeeded"&&!!job.video_url&&
      job.quality_review?.status==="failed"&&!job.quality_review.accepted);
    return take?[{segment_id:row.segment_id,run_id:take.id,index:row.index,title:row.title}]:[];
  })||[];
export const qualityReviewTargets=(outputs:ProductionOutputs|null|undefined)=>
  outputs?.segments.flatMap(row=>{
    const rejected=row.candidates.find(job=>job.status==="succeeded"&&!!job.video_url&&
      job.quality_review?.status==="failed"&&!job.quality_review.accepted);
    const take=rejected||row.selected;
    const status=take?.quality_review?.status;
    const needsReview=!!take&&(!status||["legacy","unreviewed","pending","manual_review","failed"].includes(status))&&
      !(status==="failed"&&take.quality_review?.accepted);
    return needsReview?[{segment_id:row.segment_id,run_id:take!.id,index:row.index,title:row.title}]:[];
  })||[];
export const productionOutputPreviewTake=(row:ProductionOutputRow)=>{
  const playable=row.candidates.filter(job=>job.status==="succeeded"&&!!job.video_url);
  return row.selected||playable.find(job=>
    job.quality_review?.status==="failed"&&!job.quality_review.accepted)||playable[0]||null;
};

const automationText=(language:UiLanguage,zh:string,en:string,ja:string,tw=zh)=>
  localText(language,{"zh-CN":zh,"zh-TW":tw,en,ja});

/** Translate durable backend progress without persisting a UI-language-specific sentence. */
export const productionAutomationDetailText=(
  detail:string|undefined,
  stage:string|undefined,
  language:UiLanguage,
)=>{
  const value=(detail||"").trim();
  const t=(zh:string,en:string,ja:string,tw=zh)=>automationText(language,zh,en,ja,tw);
  let match:RegExpExecArray|null;
  if((match=/^Building prompt for clip (\d+)$/i.exec(value)))return t("正在生成第 "+match[1]+" 段提示词","Building prompt for clip "+match[1],"クリップ "+match[1]+" のプロンプトを生成中","正在生成第 "+match[1]+" 段提示詞");
  if((match=/^Prompt ready for clip (\d+)$/i.exec(value)))return t("第 "+match[1]+" 段提示词已通过检查","Prompt ready for clip "+match[1],"クリップ "+match[1]+" のプロンプト準備完了","第 "+match[1]+" 段提示詞已通過檢查");
  if((match=/^Repairing prompt for clip (\d+)$/i.exec(value)))return t("正在自动修复第 "+match[1]+" 段提示词","Repairing prompt for clip "+match[1],"クリップ "+match[1]+" のプロンプトを自動修正中","正在自動修復第 "+match[1]+" 段提示詞");
  if((match=/^Retrying prompt (\d+) in (\d+)s$/i.exec(value)))return t(match[2]+" 秒后重试第 "+match[1]+" 段提示词","Retrying prompt "+match[1]+" in "+match[2]+"s",match[2]+"秒後にクリップ "+match[1]+" のプロンプトを再試行",match[2]+" 秒後重試第 "+match[1]+" 段提示詞");
  if((match=/^Submitting clip (\d+)$/i.exec(value)))return t("正在提交第 "+match[1]+" 段视频","Submitting clip "+match[1],"クリップ "+match[1]+" を送信中","正在提交第 "+match[1]+" 段影片");
  if((match=/^Retrying clip (\d+) in (\d+)s$/i.exec(value)))return t(match[2]+" 秒后重试第 "+match[1]+" 段视频", "Retrying clip "+match[1]+" in "+match[2]+"s",match[2]+"秒後にクリップ "+match[1]+" を再試行",match[2]+" 秒後重試第 "+match[1]+" 段影片");
  const exact:Record<string,[string,string,string,string]>={
    "Checking missing work":["正在核对缺失内容","Checking missing work","不足している作業を確認中","正在核對缺失內容"],
    "Preparing GPU":["正在准备 GPU","Preparing GPU","GPUを準備中","正在準備 GPU"],
    "Submitting video":["正在提交视频","Submitting video","映像を送信中","正在提交影片"],
    "Video submitted":["视频已提交，等待生成","Video submitted; waiting to render","映像を送信しました。生成待ちです","影片已提交，等待生成"],
    "Queued in ComfyUI":["已进入 ComfyUI 队列","Queued in ComfyUI","ComfyUIの待機列に入りました","已進入 ComfyUI 佇列"],
    "Generating video":["ComfyUI 正在生成视频","Generating video in ComfyUI","ComfyUIで映像を生成中","ComfyUI 正在生成影片"],
    "Waiting for ComfyUI result":["正在等待 ComfyUI 返回结果","Waiting for the ComfyUI result","ComfyUIの結果を待機中","正在等待 ComfyUI 回傳結果"],
    "Reconnecting to ComfyUI":["正在重新连接 ComfyUI","Reconnecting to ComfyUI","ComfyUIへ再接続中","正在重新連接 ComfyUI"],
    "Check ComfyUI progress":["正在核对 ComfyUI 进度","Checking ComfyUI progress","ComfyUIの進捗を確認中","正在核對 ComfyUI 進度"],
    "Video ready":["视频已生成","Video ready","映像の生成完了","影片已生成"],
    "Reviewing completed takes":["正在质检已完成版本","Reviewing completed takes","完成テイクを品質検査中","正在質檢已完成版本"],
    "Assembling initial cut":["正在自动合并初版成片","Assembling the initial cut","初版を自動結合中","正在自動合併初版成片"],
    "Assembling reviewed film":["正在重新合并修复后的成片","Reassembling the reviewed film","修正後の映像を再結合中","正在重新合併修復後的成片"],
    "Initial cut ready; optional quality review is available":["初版成片已完成，可按需启动质检","Initial cut ready; optional quality review is available","初版が完成しました。必要に応じて品質検査できます","初版成片已完成，可按需啟動質檢"],
    "Reviewed film complete":["修复后的成片已完成","Reviewed film complete","修正後の映像が完成しました","修復後的成片已完成"],
    "Waiting for Studio restart":["正在等待 Studio 重启后继续","Waiting for Studio to restart","Studioの再起動後に再開します","正在等待 Studio 重新啟動後繼續"],
    "Needs attention":["需要处理后才能继续","Needs attention","対応が必要です","需要處理後才能繼續"],
  };
  if(exact[value])return localText(language,{"zh-CN":exact[value][0],en:exact[value][1],ja:exact[value][2],"zh-TW":exact[value][3]});
  // Keep an unknown diagnostic verbatim in English, but do not leak backend
  // English into the Chinese/Japanese interfaces. The raw value remains in
  // the progress element's title for troubleshooting.
  if(value&&language==="en")return value;
  if(stage==="prompts")return t("正在准备提示词","Preparing prompts","プロンプトを準備中","正在準備提示詞");
  if(stage==="videos")return t("正在生成视频","Rendering video","映像を生成中","正在生成影片");
  if(stage==="merge")return t("正在合并成片","Assembling film","映像を結合中","正在合併成片");
  return t("正在核对任务进度","Checking task progress","処理状況を確認中","正在核對任務進度");
};

export type ProductionAutomationSnapshot={
  stage:string;currentIndex:number;total:number;promptReady:number;rendered:number;
  accepted:number;pendingReview:number;rejected:number;manualPending:number;blocked:number;reviewEnabled:boolean;percent:number;
};
export const productionAutomationSnapshot=(
  automation:ProductionAutomation|null|undefined,
  segments:Segment[]|null|undefined,
  outputs:ProductionOutputs|null|undefined,
  requirePromptReview=true,
):ProductionAutomationSnapshot|null=>{
  if(!automation)return null;
  const total=Math.max(automation.total||0,segments?.length||0,outputs?.segment_count||0);
  const regenerationPending=new Set(automation.regenerate_prompt_ids||[]);
  const promptReady=automation.regenerate_all
    ?Math.max(0,total-regenerationPending.size)
    :(segments||[]).filter(segment=>
      (segment.status==="ready"&&!!segment.video_prompt?.trim()&&!segment.stale_reasons?.length&&
        (!requirePromptReview||segment.prompt_quality?.status==="passed"))||segmentHasCompletedVideo(segment,outputs)).length;
  const renderedRows=(outputs?.segments||[]).filter(row=>automation.regenerate_all
    ?!regenerationPending.has(row.segment_id)&&row.selected?.status==="succeeded"&&!!row.selected.video_url
    :row.candidates.some(job=>job.status==="succeeded"&&!!job.video_url));
  const reviewingRow=(outputs?.segments||[]).find(row=>row.candidates.some(job=>
    ["pending","reviewing"].includes(job.quality_review?.status||"")));
  const pendingReview=(outputs?.segments||[]).filter(row=>row.candidates.some(job=>
    ["pending","reviewing"].includes(job.quality_review?.status||""))).length;
  const rejected=(outputs?.segments||[]).filter(row=>row.candidates.some(job=>
    job.status==="succeeded"&&job.quality_review?.status==="failed"&&!job.quality_review.accepted)).length;
  const accepted=automation.regenerate_all?renderedRows.length:Math.max(automation.completed||0,outputs?.ready_count||0);
  const reviewEnabled=automation.review===true;
  const manualPending=outputs?.manual_quality_pending_count||0;
  const blocked=automation.blocked_segments?.length||0;
  const pipelineStages=reviewEnabled?3:2;
  const workflowUnits=Math.max(1,total*pipelineStages+(automation.merge?1:0));
  let completedUnits=Math.min(total,promptReady)+Math.min(total,renderedRows.length)+(reviewEnabled?Math.min(total,accepted):0);
  if(automation.stage==="merge")completedUnits=Math.max(completedUnits,total*pipelineStages+.5);
  if(automation.status==="completed")completedUnits=workflowUnits;
  const percent=Math.max(0,Math.min(100,Math.round(completedUnits/workflowUnits*100)));
  const inferredIndex=reviewingRow?.index||Math.min(total,Math.max(1,accepted+rejected+1));
  return {
    stage:automation.stage||"scan",currentIndex:automation.current_index||inferredIndex,total,
    promptReady,rendered:renderedRows.length,accepted,pendingReview,rejected,manualPending,blocked,reviewEnabled,percent,
  };
};

export type TimeoutRecoveryKind="ai"|"automation"|"video"|"quality"|"idle";
export const timeoutRecoveryKind=(
  connection:{busy?:boolean}|null|undefined,
  overview:Pick<ProductionOutputs,"automation"|"active_jobs"|"quality_batch">|null|undefined,
):TimeoutRecoveryKind=>{
  if(overview?.automation&&["running","retrying"].includes(overview.automation.status))return "automation";
  if((overview?.active_jobs||0)>0)return "video";
  if(overview?.quality_batch?.status==="running")return "quality";
  if(connection?.busy)return "ai";
  return "idle";
};

export type FullRunPreparationStep="cards"|"episodes"|"storyboard";
const CONTINUITY_GUARD_ADVISORY="Continuity guard corrected temporal cast conflicts:";
const AUTHORED_TIMING_REPLAN_WARNING="Saved storyboard does not match the authored shot timing.";
const authoredTimingNeedsReplan=(value:Pick<Production,"planner_warning">|null|undefined)=>
  !!value?.planner_warning?.startsWith(AUTHORED_TIMING_REPLAN_WARNING);
export const fullRunPreparationComplete=(step:FullRunPreparationStep,value:Pick<Production,
  "card_plan_source_hash"|"card_planner_warning"|"planner_warning"|"episodes"|"segments">|null|undefined)=>{
  if(!value)return false;
  // A warning records a preserved failure, not a completed preparation step.
  // The backend clears a stale readiness hash when the current-source attempt
  // fails, so only the durable hash may advance or recover a one-click run.
  if(step==="cards")return !!value.card_plan_source_hash;
  if(step==="episodes")return value.episodes.length>0;
  const warning=(value.planner_warning||"").trim();
  const requiresReplan=!!warning&&!warning.startsWith(CONTINUITY_GUARD_ADVISORY);
  return value.segments.length>0&&!requiresReplan;
};

const MAX_PRODUCTION_BRIEF_CHARACTERS=120000;
export const PRODUCTION_ASPECT_RATIOS=["16:9","9:16","1:1","4:3","3:4"] as const;
export const productionAspectRatioDefault=(project:Pick<Project,"aspect_ratio">)=>
  PRODUCTION_ASPECT_RATIOS.includes(project.aspect_ratio as typeof PRODUCTION_ASPECT_RATIOS[number])
    ?project.aspect_ratio:"16:9";

const blank = (project:Project) => ({
  // A new episode/part is deliberately empty. The current Scene Studio
  // project is still the technical render source, but its creative content
  // must never look like user-authored production data unless explicitly
  // imported below.
  title: "",
  language: (project.production_language||"zh-CN") as Production["language"],
  prompt_version:"continuity_director" as Production["prompt_version"],
  brief: "",
  style_bible: "",
  character_bible: "",
  continuity_notes: "",series_voice_style:"",
  visual_style_preset:"cinematic_realism",visual_style_custom:"",narrative_style:"cinematic",narrative_style_custom:"",narrative_notes:"",
  episode_count:1,episode_minutes:8,card_collection_name:"",
  video_aspect_ratio:productionAspectRatioDefault(project),video_resolution:"1.0",
  video_quality:project.mode==="ref2va"?"lora8":"fast",video_steps:"auto" as Production["video_steps"],
  overview_asset_ids:{characters:null,wardrobe:null,props:null,environments:null},
});
const sleep = (ms:number) => new Promise(resolve=>setTimeout(resolve,ms));
export const productionKeyframeSize=(aspect:string)=>({
  "16:9":{width:768,height:432},"9:16":{width:432,height:768},
  "1:1":{width:768,height:768},"4:3":{width:768,height:576},
  "3:4":{width:576,height:768},
}[aspect]||{width:768,height:432});
const formatSeconds=(value?:number|null)=>value==null?"—":value<60?`${value.toFixed(value<10?1:0)}s`:`${Math.floor(value/60)}m ${Math.round(value%60)}s`;
const formatProjectDate=(value:number,language:UiLanguage)=>new Intl.DateTimeFormat(language,{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}).format(new Date(value*1000));
const safeDownloadName=(value:string)=>value.replace(/[\\/:*?"<>|]+/g,"-").trim().slice(0,80)||"H3-production";
const episodeTiming=(minutes:number)=>{
  const targetSeconds=Math.max(5,Math.round(minutes*60));
  const minimum=Math.max(1,Math.ceil(targetSeconds/15));
  const maximum=Math.max(minimum,Math.floor(targetSeconds/5));
  const preferred=Math.max(1,Math.floor(targetSeconds/10+0.5));
  return {targetSeconds,recommendedClips:Math.min(64,Math.max(minimum,Math.min(maximum,preferred)))};
};
const projectText=(language:UiLanguage,zh:string,en:string,ja:string,tw=zh)=>localText(language,{"zh-CN":zh,"zh-TW":tw,en,ja});
export function productionStoryExport(value:Production){
  const tx=(zh:string,en:string,ja:string,tw=zh)=>projectText(value.language,zh,en,ja,tw);
  const empty=tx("（尚未规划）","(not planned)","（未計画）","（尚未規劃）");
  const episodes=value.episodes.map(ep=>`## ${String(ep.index).padStart(2,"0")} · ${ep.title}\n\n${ep.logline}\n\n${ep.story}\n\n**${tx("连续性","Continuity","連続性","連續性")}：** ${ep.continuity_notes}`).join("\n\n");
  const clips=value.segments.map(s=>`### ${String(s.index).padStart(2,"0")} · ${s.title} · ${s.duration}s\n\n${s.story}\n\n- ${tx("场景","Setting","場所","場景")}：${s.setting}\n- ${tx("可见动作","Visible action","画面内の動作","可見動作")}：${s.action}\n- ${tx("结束状态","Ending","終了状態","結束狀態")}：${s.ending}`).join("\n\n");
  return `# ${value.title}\n\n## ${tx("故事原文 / 剧本","Source story / screenplay","物語原文・脚本","故事原文／劇本")}\n\n${value.brief}\n\n## ${tx("角色圣经","Character bible","キャラクター設定","角色聖經")}\n\n${value.character_bible}\n\n## ${tx("视觉风格圣经","Visual style bible","視覚スタイル設定","視覺風格聖經")}\n\n${value.style_bible}\n\n## ${tx("全剧声线风格","Series voice style","シリーズ音声スタイル","全劇聲線風格")}\n\n${value.series_voice_style||empty}\n\n## ${tx("全片连续性","Film-wide continuity","全編の連続性","全片連續性")}\n\n${value.continuity_notes}\n\n# ${tx("剧集规划","Episode plan","エピソード計画","劇集規劃")}\n\n${episodes||empty}\n\n# ${tx("当前集分镜","Current episode clips","現在話のクリップ","目前集分鏡")}\n\n${clips||empty}\n`;
}
export function productionDialogueExport(value:Production){
  const tx=(zh:string,en:string,ja:string,tw=zh)=>projectText(value.language,zh,en,ja,tw);
  const languageName=tx("简体中文","English","日本語","繁體中文");
  const lines=value.segments.flatMap(s=>s.dialogue.map((d,i)=>`[${String(s.index).padStart(2,"0")}.${i+1}] ${d.speaker}${d.voiceover?tx("（画外音）"," (V.O.)","（画外音）","（畫外音）"):""}：${d.text}`));
  return `${value.title}\n${tx("项目语言","Project language","プロジェクト言語","專案語言")}：${languageName}\n\n${lines.join("\n")||tx("（无对白）","(no dialogue)","（台詞なし）","（無對白）")}\n`;
}
const CARD_KINDS:CardKind[]=["characters","wardrobe","props","environments","voices","styles"];
const QUEUE_PAUSE_SIGNAL="__H3_PRODUCTION_PAUSE_REQUESTED__";
const OVERVIEW_CARD_KINDS:OverviewCardKind[]=["characters","wardrobe","props","environments"];
const CARD_META:Record<CardKind,{title:Record<UiLanguage,string>;hint:Record<UiLanguage,string>;upload:Record<UiLanguage,string>}>= {
  characters:{
    title:{"zh-CN":"角色卡","zh-TW":"角色卡",en:"Character cards",ja:"キャラクターカード"},
    hint:{"zh-CN":"上传图时，图片主导脸、发型、体型与可见标志；文字负责姓名、身份与连续性绑定。建议每个角色至少一张清晰独立图。","zh-TW":"上傳圖片時，圖片主導臉、髮型、體型與可見標誌；文字負責姓名、身分與連續性綁定。建議每個角色至少一張清晰獨立圖。",en:"When an image is uploaded, it leads visible face, hair, build and distinctive marks; text controls identity and continuity binding. Keep at least one clear solo image per character.",ja:"画像がある場合、顔・髪型・体格・目に見える特徴は画像を優先し、文章は名前・身元・連続性の紐付けを管理します。各人物に鮮明な単独画像を推奨します。"},
    upload:{"zh-CN":"上传角色图","zh-TW":"上傳角色圖",en:"Upload character image",ja:"人物画像を追加"}},
  wardrobe:{
    title:{"zh-CN":"服装卡","zh-TW":"服裝卡",en:"Wardrobe cards",ja:"衣装カード"},
    hint:{"zh-CN":"与角色分开管理，换装时不会污染角色身份。","zh-TW":"與角色分開管理，換裝時不會污染角色身分。",en:"Keep clothing separate from identity so outfit changes do not alter the character.",ja:"人物の識別と衣装を分け、着替えても人物が変化しないようにします。"},
    upload:{"zh-CN":"上传服装图","zh-TW":"上傳服裝圖",en:"Upload wardrobe image",ja:"衣装画像を追加"}},
  props:{
    title:{"zh-CN":"道具卡","zh-TW":"道具卡",en:"Prop cards",ja:"小道具カード"},
    hint:{"zh-CN":"关键或反复出现的道具；普通物件只写文字即可。","zh-TW":"關鍵或反覆出現的道具；普通物件只寫文字即可。",en:"Use for important or recurring props; ordinary objects can remain text-only.",ja:"重要または繰り返し登場する小道具用。一般的な物は文字だけで十分です。"},
    upload:{"zh-CN":"上传道具图","zh-TW":"上傳道具圖",en:"Upload prop image",ja:"小道具画像を追加"}},
  environments:{
    title:{"zh-CN":"环境卡","zh-TW":"環境卡",en:"Environment cards",ja:"環境カード"},
    hint:{"zh-CN":"固定空间、布局与光线；推荐一张能看清全局的广角图。","zh-TW":"固定空間、配置與光線；建議一張能看清全局的廣角圖。",en:"Lock the space, layout and light. A clear wide establishing image works best.",ja:"空間・配置・光を固定します。全体が分かる広角画像がおすすめです。"},
    upload:{"zh-CN":"上传环境图","zh-TW":"上傳環境圖",en:"Upload environment image",ja:"環境画像を追加"}},
  voices:{
    title:{"zh-CN":"角色声线卡","zh-TW":"角色聲線卡",en:"Voice cards",ja:"ボイスカード"},
    hint:{"zh-CN":"绑定角色并填写文字声线。音频可选；一旦上传，2–15 秒单人干声将作为音色与节奏的第一依据，文字负责补充表演和禁忌。","zh-TW":"綁定角色並填寫文字聲線。音訊可選；一旦上傳，2–15 秒單人乾聲將作為音色與節奏的第一依據，文字負責補充表演和禁忌。",en:"Bind a character and write voice direction. Audio is optional; once supplied, the clean 2–15 second solo sample becomes the primary authority for vocal identity and cadence, with text supplementing performance and exclusions.",ja:"人物に紐付けて音声指示を記入します。音声は任意ですが、追加した2〜15秒の単独ドライ音声を声質とリズムの最優先資料とし、文章で演技と禁止事項を補います。"},
    upload:{"zh-CN":"上传声线音频（可选）","zh-TW":"上傳聲線音訊（可選）",en:"Upload voice sample (optional)",ja:"音声サンプルを追加（任意）"}},
  styles:{
    title:{"zh-CN":"风格卡","zh-TW":"風格卡",en:"Style cards",ja:"スタイルカード"},
    hint:{"zh-CN":"直接输入全片画风、色彩、材质和禁忌即可；风格图完全可选。","zh-TW":"直接輸入全片畫風、色彩、材質和禁忌即可；風格圖完全可選。",en:"Text alone can define the film's art direction, color, material and exclusions; an image is optional.",ja:"作品全体の画風・色・質感・禁止事項は文字だけで設定できます。画像は任意です。"},
    upload:{"zh-CN":"上传风格图（可选）","zh-TW":"上傳風格圖（可選）",en:"Upload style image (optional)",ja:"スタイル画像を追加（任意）"}},
};
const LANGUAGE_OPTIONS:[Production["language"],string][]=[["en","English"],["ja","日本語"],["zh-CN","简体中文"],["zh-TW","繁體中文"]];
const LANGUAGE_NAMES:Record<Production["language"],string>={"zh-CN":"Simplified Chinese","zh-TW":"Traditional Chinese",en:"English",ja:"Japanese"};
const CARD_DEFAULT_NAMES:Record<Production["language"],Record<CardKind,string>>={
  "zh-CN":{characters:"角色卡",wardrobe:"服装卡",props:"道具卡",environments:"环境卡",voices:"角色声线卡",styles:"风格卡"},
  "zh-TW":{characters:"角色卡",wardrobe:"服裝卡",props:"道具卡",environments:"環境卡",voices:"角色聲線卡",styles:"風格卡"},
  en:{characters:"Character card",wardrobe:"Wardrobe card",props:"Prop card",environments:"Environment card",voices:"Voice card",styles:"Style card"},
  ja:{characters:"キャラクターカード",wardrobe:"衣装カード",props:"小道具カード",environments:"環境カード",voices:"ボイスカード",styles:"スタイルカード"},
};
type Localized4 = [string,string,string,string];
type StyleOption = {id:string;group:string;label:Localized4;description:Localized4};
type StyleGroup = {id:string;label:Localized4};
const VISUAL_STYLE_GROUPS:StyleGroup[]=[
  {
    "id": "live",
    "label": [
      "实拍与电影",
      "Live action & cinema",
      "実写・映画",
      "實拍與電影"
    ]
  },
  {
    "id": "animation",
    "label": [
      "动画与插画",
      "Animation & illustration",
      "アニメ・イラスト",
      "動畫與插畫"
    ]
  },
  {
    "id": "art",
    "label": [
      "艺术与实验",
      "Art & experimental",
      "芸術・実験",
      "藝術與實驗"
    ]
  },
  {
    "id": "personal",
    "label": [
      "个性化",
      "Personal",
      "カスタム",
      "個人化"
    ]
  }
];
const VISUAL_STYLES:StyleOption[]=[
  {
    "id": "cinematic_realism",
    "group": "live",
    "label": [
      "电影写实",
      "Cinematic realism",
      "映画的リアリズム",
      "電影寫實"
    ],
    "description": [
      "自然肤质与材质、合理光源、克制的镜头语言。",
      "Natural skin and materials, motivated light and restrained lens language.",
      "自然な肌と質感、必然性のある光、抑制されたレンズ表現。",
      "自然膚質與材質、合理光源、克制的鏡頭語言。"
    ]
  },
  {
    "id": "hollywood_blockbuster",
    "group": "live",
    "label": [
      "商业大片",
      "Studio blockbuster",
      "スタジオ大作",
      "商業大片"
    ],
    "description": [
      "宏大调度、清晰主光、强轮廓与高完成度视效。",
      "Large-scale staging, clear key light, strong silhouettes and polished effects.",
      "大規模な演出、明快な主光、強い輪郭、高品質なVFX。",
      "宏大調度、清晰主光、強輪廓與高完成度視效。"
    ]
  },
  {
    "id": "commercial_clean",
    "group": "live",
    "label": [
      "高端广告",
      "Premium commercial",
      "高級CM",
      "高端廣告"
    ],
    "description": [
      "干净材质、精准产品光、明亮层次与受控运动。",
      "Clean materials, precise product lighting, bright separation and controlled motion.",
      "清潔な質感、精密な商品照明、明るい分離感と制御された動き。",
      "乾淨材質、精準產品光、明亮層次與受控運動。"
    ]
  },
  {
    "id": "documentary",
    "group": "live",
    "label": [
      "自然纪录片",
      "Documentary naturalism",
      "ドキュメンタリー自然主義",
      "自然紀錄片"
    ],
    "description": [
      "自然光、观察式摄影、可信场景与不刻意表演。",
      "Available light, observational camera, credible locations and unforced performance.",
      "自然光、観察的カメラ、信頼できる場所と作りすぎない演技。",
      "自然光、觀察式攝影、可信場景與不刻意表演。"
    ]
  },
  {
    "id": "neorealism",
    "group": "live",
    "label": [
      "新现实主义",
      "Neorealism",
      "ネオリアリズム",
      "新現實主義"
    ],
    "description": [
      "真实地点、生活质感、长镜头与非戏剧化观察。",
      "Real locations, lived-in texture, long takes and de-dramatized observation.",
      "実在の場所、生活感、長回し、非劇的な観察。",
      "真實地點、生活質感、長鏡頭與非戲劇化觀察。"
    ]
  },
  {
    "id": "handheld_indie",
    "group": "live",
    "label": [
      "手持独立电影",
      "Handheld indie",
      "手持ちインディー",
      "手持獨立電影"
    ],
    "description": [
      "贴近人物的手持机位、自然噪点、亲密表演与有限光源。",
      "Character-close handheld framing, natural grain, intimate acting and limited light.",
      "人物に寄る手持ち、自然な粒子、親密な演技、限られた光源。",
      "貼近人物的手持機位、自然噪點、親密表演與有限光源。"
    ]
  },
  {
    "id": "historical_epic",
    "group": "live",
    "label": [
      "历史史诗",
      "Historical epic",
      "歴史叙事詩",
      "歷史史詩"
    ],
    "description": [
      "大尺度场景、层次群像、时代材质与庄重镜头运动。",
      "Grand scale, layered crowds, period materials and stately camera movement.",
      "大規模な場面、重層的な群像、時代素材、荘重なカメラ。",
      "大尺度場景、層次群像、時代材質與莊重鏡頭運動。"
    ]
  },
  {
    "id": "fashion_editorial",
    "group": "live",
    "label": [
      "时尚大片",
      "Fashion editorial",
      "ファッション・エディトリアル",
      "時尚大片"
    ],
    "description": [
      "造型优先、雕塑光、图形构图与精确姿态。",
      "Styling-first design, sculpted light, graphic composition and precise posing.",
      "スタイリング重視、彫刻的な光、図形的構図、精密なポーズ。",
      "造型優先、雕塑光、圖形構圖與精確姿態。"
    ]
  },
  {
    "id": "music_video",
    "group": "live",
    "label": [
      "音乐影像",
      "Music video",
      "ミュージックビデオ",
      "音樂影像"
    ],
    "description": [
      "节奏化剪辑、大胆色彩、表现性镜头与视觉转场。",
      "Rhythmic cutting, bold color, expressive camera and visual transitions.",
      "リズム編集、大胆な色、表現的カメラ、視覚的転換。",
      "節奏化剪輯、大膽色彩、表現性鏡頭與視覺轉場。"
    ]
  },
  {
    "id": "romantic_soft",
    "group": "live",
    "label": [
      "柔光浪漫",
      "Soft romantic",
      "ソフト・ロマンティック",
      "柔光浪漫"
    ],
    "description": [
      "柔和逆光、低反差肤色、浅景深与温柔色调。",
      "Soft backlight, low-contrast skin, shallow depth and gentle color.",
      "柔らかな逆光、低コントラストの肌、浅い被写界深度、穏やかな色。",
      "柔和逆光、低反差膚色、淺景深與溫柔色調。"
    ]
  },
  {
    "id": "film_noir",
    "group": "live",
    "label": [
      "经典黑色电影",
      "Classic film noir",
      "クラシック・ノワール",
      "經典黑色電影"
    ],
    "description": [
      "低调高反差、深阴影、斜线构图与压迫城市氛围。",
      "Low-key contrast, deep shadows, diagonal framing and oppressive urban mood.",
      "ローキー高コントラスト、深い影、斜線構図、圧迫的都市感。",
      "低調高反差、深陰影、斜線構圖與壓迫城市氛圍。"
    ]
  },
  {
    "id": "neo_noir",
    "group": "live",
    "label": [
      "现代新黑色",
      "Neo-noir",
      "ネオ・ノワール",
      "現代新黑色"
    ],
    "description": [
      "冷暖霓虹、主观机位、现代都市孤独与道德暧昧。",
      "Cool-warm neon, subjective framing, urban isolation and moral ambiguity.",
      "寒暖ネオン、主観的構図、都市の孤独、道徳的曖昧さ。",
      "冷暖霓虹、主觀機位、現代都市孤獨與道德曖昧。"
    ]
  },
  {
    "id": "horror_expressionist",
    "group": "live",
    "label": [
      "表现主义恐怖",
      "Expressionist horror",
      "表現主義ホラー",
      "表現主義恐怖"
    ],
    "description": [
      "畸变阴影、倾斜空间、局部光源与心理压迫。",
      "Distorted shadows, canted space, isolated light and psychological pressure.",
      "歪んだ影、傾いた空間、局所光、心理的圧迫。",
      "畸變陰影、傾斜空間、局部光源與心理壓迫。"
    ]
  },
  {
    "id": "cyberpunk_neon",
    "group": "live",
    "label": [
      "赛博霓虹",
      "Cyberpunk neon",
      "サイバーパンク・ネオン",
      "賽博霓虹"
    ],
    "description": [
      "湿润夜景、密集霓虹、技术层叠与高色彩分离。",
      "Wet night streets, dense neon, layered technology and strong color separation.",
      "濡れた夜景、密集ネオン、技術の重層、強い色分離。",
      "濕潤夜景、密集霓虹、技術層疊與高色彩分離。"
    ]
  },
  {
    "id": "retro_scifi",
    "group": "live",
    "label": [
      "复古科幻",
      "Retro science fiction",
      "レトロSF",
      "復古科幻"
    ],
    "description": [
      "实用主义未来感、模拟界面、大胆几何与年代色彩。",
      "Practical futurism, analog interfaces, bold geometry and period color.",
      "実用的未来像、アナログUI、大胆な幾何学、時代色。",
      "實用主義未來感、模擬介面、大膽幾何與年代色彩。"
    ]
  },
  {
    "id": "anime_2d",
    "group": "animation",
    "label": [
      "二维日系动画",
      "2D anime",
      "2Dアニメ",
      "二維日系動畫"
    ],
    "description": [
      "清晰线稿、表现性演技、赛璐璐明暗与易读轮廓。",
      "Clean line art, expressive acting, cel shading and readable silhouettes.",
      "明快な線、表情豊かな演技、セル塗り、読みやすい輪郭。",
      "清晰線稿、表現性演技、賽璐璐明暗與易讀輪廓。"
    ]
  },
  {
    "id": "anime_cinematic",
    "group": "animation",
    "label": [
      "电影级动画",
      "Cinematic anime",
      "劇場アニメ",
      "電影級動畫"
    ],
    "description": [
      "动画造型结合真实镜头、体积光、精细背景与电影调色。",
      "Anime design with grounded lenses, volumetric light, detailed backgrounds and cinematic grading.",
      "アニメ造形に実写的レンズ、体積光、精密背景、映画調色を融合。",
      "動畫造型結合真實鏡頭、體積光、精細背景與電影調色。"
    ]
  },
  {
    "id": "stylized_3d",
    "group": "animation",
    "label": [
      "风格化三维动画",
      "Stylized 3D",
      "スタイライズ3D",
      "風格化三維動畫"
    ],
    "description": [
      "雕塑感造型、统一材质、图形化灯光与动画友好细节。",
      "Sculpted forms, coherent materials, graphic lighting and animation-friendly detail.",
      "彫刻的造形、統一材質、図形的照明、動かしやすい細部。",
      "雕塑感造型、統一材質、圖形化燈光與動畫友好細節。"
    ]
  },
  {
    "id": "photoreal_cgi",
    "group": "animation",
    "label": [
      "照片级 CG",
      "Photoreal CGI",
      "フォトリアルCG",
      "照片級 CG"
    ],
    "description": [
      "物理材质、可信全局光照、精细表面与真实镜头缺陷。",
      "Physical materials, believable global light, fine surfaces and realistic lens imperfections.",
      "物理材質、自然な大域照明、精密表面、実写的レンズの癖。",
      "物理材質、可信全局光照、精細表面與真實鏡頭缺陷。"
    ]
  },
  {
    "id": "stop_motion",
    "group": "animation",
    "label": [
      "定格黏土动画",
      "Stop-motion / clay",
      "ストップモーション",
      "定格黏土動畫"
    ],
    "description": [
      "手工模型、可见触感、逐帧节奏与微小材质变化。",
      "Hand-built models, tactile surfaces, frame-by-frame rhythm and subtle material variation.",
      "手作り模型、触感、コマ撮りのリズム、微細な素材変化。",
      "手工模型、可見觸感、逐幀節奏與微小材質變化。"
    ]
  },
  {
    "id": "storybook",
    "group": "animation",
    "label": [
      "绘本插画",
      "Storybook illustration",
      "絵本イラスト",
      "繪本插畫"
    ],
    "description": [
      "绘画化形状、可触肌理、温暖构图与柔和节奏。",
      "Painterly shapes, tactile texture, warm composition and gentle rhythm.",
      "絵画的な形、触感ある質感、温かな構図、穏やかなリズム。",
      "繪畫化形狀、可觸肌理、溫暖構圖與柔和節奏。"
    ]
  },
  {
    "id": "ink_animation",
    "group": "animation",
    "label": [
      "东方水墨动画",
      "Ink-wash animation",
      "水墨アニメ",
      "東方水墨動畫"
    ],
    "description": [
      "墨色晕染、纸张肌理、诗意留白与优雅运动。",
      "Ink diffusion, paper texture, poetic negative space and elegant motion.",
      "墨のにじみ、紙の質感、詩的余白、優雅な動き。",
      "墨色暈染、紙張肌理、詩意留白與優雅運動。"
    ]
  },
  {
    "id": "watercolor",
    "group": "animation",
    "label": [
      "水彩动画",
      "Watercolor animation",
      "水彩アニメ",
      "水彩動畫"
    ],
    "description": [
      "透明叠色、湿边纹理、柔和轮廓与流动色块。",
      "Transparent washes, wet edges, soft contours and flowing color fields.",
      "透明な重ね色、湿った縁、柔らかな輪郭、流れる色面。",
      "透明疊色、濕邊紋理、柔和輪廓與流動色塊。"
    ]
  },
  {
    "id": "graphic_novel",
    "group": "animation",
    "label": [
      "漫画图像小说",
      "Graphic novel",
      "グラフィックノベル",
      "漫畫圖像小說"
    ],
    "description": [
      "强墨线、网点或块面阴影、面板式构图与冲击动作。",
      "Bold inks, halftone or blocked shadows, panel-like framing and punchy action.",
      "太いインク線、網点・面影、コマ的構図、強い動作。",
      "強墨線、網點或塊面陰影、面板式構圖與衝擊動作。"
    ]
  },
  {
    "id": "surreal_dream",
    "group": "art",
    "label": [
      "超现实梦境",
      "Surreal dream",
      "シュルレアルな夢",
      "超現實夢境"
    ],
    "description": [
      "不可能空间、象征转化、梦境光线与有意的不连续。",
      "Impossible space, symbolic transformation, dream light and intentional discontinuity.",
      "不可能空間、象徴的変容、夢の光、意図的な不連続。",
      "不可能空間、象徵轉化、夢境光線與有意的不連續。"
    ]
  },
  {
    "id": "poetic_minimal",
    "group": "art",
    "label": [
      "诗意极简",
      "Poetic minimalism",
      "詩的ミニマリズム",
      "詩意極簡"
    ],
    "description": [
      "少量元素、精确留白、长静观与克制色彩。",
      "Few elements, precise negative space, long observation and restrained color.",
      "少ない要素、精密な余白、長い観察、抑制された色。",
      "少量元素、精確留白、長靜觀與克制色彩。"
    ]
  },
  {
    "id": "custom",
    "group": "personal",
    "label": [
      "自定义视觉风格",
      "Custom visual style",
      "カスタム視覚スタイル",
      "自訂視覺風格"
    ],
    "description": [
      "用自己的文字或风格参考图定义视觉；有图时图片分析优先。",
      "Define the look with your own text or style image; image analysis takes priority when present.",
      "文章またはスタイル画像で定義し、画像があれば分析結果を優先します。",
      "用自己的文字或風格參考圖定義視覺；有圖時圖片分析優先。"
    ]
  }
];
const NARRATIVE_STYLE_GROUPS:StyleGroup[]=[
  {
    "id": "adapt",
    "label": [
      "改编与结构",
      "Adaptation & structure",
      "脚色・構成",
      "改編與結構"
    ]
  },
  {
    "id": "pace",
    "label": [
      "节奏与视角",
      "Pacing & viewpoint",
      "テンポ・視点",
      "節奏與視角"
    ]
  },
  {
    "id": "format",
    "label": [
      "系列与类型",
      "Series & genre form",
      "シリーズ・形式",
      "系列與類型"
    ]
  },
  {
    "id": "personal",
    "label": [
      "个性化",
      "Personal",
      "カスタム",
      "個人化"
    ]
  }
];
const NARRATIVE_STYLES:StyleOption[]=[
  {
    "id": "faithful",
    "group": "adapt",
    "label": [
      "忠于原作",
      "Faithful adaptation",
      "原作忠実",
      "忠於原作"
    ],
    "description": [
      "保持剧情、人物动机与事件顺序，只做必要影视化压缩。",
      "Preserve plot, motivation and order; compress only where screen storytelling requires it.",
      "物語・動機・順序を保ち、映像化に必要な圧縮だけを行います。",
      "保持劇情、人物動機與事件順序，只做必要影視化壓縮。"
    ]
  },
  {
    "id": "three_act",
    "group": "adapt",
    "label": [
      "三幕式",
      "Three-act structure",
      "三幕構成",
      "三幕式"
    ],
    "description": [
      "建立—对抗—解决，转折点清晰，因果持续推进。",
      "Setup, confrontation and resolution with clear causal turning points.",
      "設定・対立・解決を明確な転換点と因果で進めます。",
      "建立—對抗—解決，轉折點清晰，因果持續推進。"
    ]
  },
  {
    "id": "five_act",
    "group": "adapt",
    "label": [
      "五幕式长篇",
      "Five-act long form",
      "五幕長編",
      "五幕式長篇"
    ],
    "description": [
      "用五个阶段容纳更长铺垫、升级、危机、高潮与余韵。",
      "Use five phases for setup, escalation, crisis, climax and aftermath.",
      "導入・上昇・危機・頂点・余韻を五段階で描きます。",
      "用五個階段容納更長鋪墊、升級、危機、高潮與餘韻。"
    ]
  },
  {
    "id": "eight_sequence",
    "group": "adapt",
    "label": [
      "八序列结构",
      "Eight-sequence structure",
      "8シークエンス構成",
      "八序列結構"
    ],
    "description": [
      "把长片切成八个有目标、转折和阶段回报的连续单元。",
      "Organize a feature into eight goal-driven sequences with turns and payoffs.",
      "長編を目標・転換・回収を持つ8つの連続単位に構成します。",
      "把長片切成八個有目標、轉折和階段回報的連續單元。"
    ]
  },
  {
    "id": "hero_journey",
    "group": "adapt",
    "label": [
      "英雄旅程",
      "Hero's journey",
      "英雄の旅",
      "英雄旅程"
    ],
    "description": [
      "围绕召唤、跨越门槛、试炼、转变与归返塑造角色弧。",
      "Shape the arc through call, threshold, trials, transformation and return.",
      "召命・境界・試練・変容・帰還で人物弧を作ります。",
      "圍繞召喚、跨越門檻、試煉、轉變與歸返塑造角色弧。"
    ]
  },
  {
    "id": "kishotenketsu",
    "group": "adapt",
    "label": [
      "起承转合",
      "Kishōtenketsu",
      "起承転結",
      "起承轉合"
    ],
    "description": [
      "以建立、发展、意外转折与重新理解完成非对抗式推进。",
      "Build through introduction, development, surprising turn and recontextualization.",
      "起・承・意外な転・再理解としての結で進めます。",
      "以建立、發展、意外轉折與重新理解完成非對抗式推進。"
    ]
  },
  {
    "id": "character_driven",
    "group": "pace",
    "label": [
      "人物驱动",
      "Character-driven",
      "人物主導",
      "人物驅動"
    ],
    "description": [
      "外部事件服务于选择、关系与内在变化。",
      "Let external events serve choices, relationships and inner change.",
      "外的事件を選択・関係・内面変化に従属させます。",
      "外部事件服務於選擇、關係與內在變化。"
    ]
  },
  {
    "id": "ensemble",
    "group": "pace",
    "label": [
      "群像交织",
      "Ensemble interweave",
      "群像交差",
      "群像交織"
    ],
    "description": [
      "平衡多名主角的目标、交叉点和共同高潮。",
      "Balance multiple protagonists, intersections and a shared climax.",
      "複数主人公の目標・交差点・共通の頂点を均衡させます。",
      "平衡多名主角的目標、交叉點和共同高潮。"
    ]
  },
  {
    "id": "slow_burn",
    "group": "pace",
    "label": [
      "慢热沉浸",
      "Slow burn",
      "スローバーン",
      "慢熱沉浸"
    ],
    "description": [
      "让关系、潜台词和压力逐层累积，延后回报。",
      "Accumulate relationships, subtext and pressure before delayed payoff.",
      "関係・行間・圧力を積み、回収を遅らせます。",
      "讓關係、潛台詞和壓力逐層累積，延後回報。"
    ]
  },
  {
    "id": "fast_paced",
    "group": "pace",
    "label": [
      "快节奏推进",
      "Fast-paced",
      "高速展開",
      "快節奏推進"
    ],
    "description": [
      "高信息密度、短场景、快速转场与连续行动目标。",
      "Use dense information, short scenes, quick transitions and consecutive goals.",
      "高密度情報、短い場面、速い転換、連続目標で進めます。",
      "高資訊密度、短場景、快速轉場與連續行動目標。"
    ]
  },
  {
    "id": "suspense",
    "group": "pace",
    "label": [
      "悬念递进",
      "Suspense escalation",
      "サスペンス上昇",
      "懸念遞進"
    ],
    "description": [
      "控制观众信息，用风险升级与阶段揭示持续加压。",
      "Control audience knowledge through escalating risk and staged reveals.",
      "観客情報を制御し、危険増幅と段階開示で圧力を高めます。",
      "控制觀眾資訊，用風險升級與階段揭示持續加壓。"
    ]
  },
  {
    "id": "mystery_reveal",
    "group": "pace",
    "label": [
      "谜题揭示",
      "Mystery reveal",
      "謎解き",
      "謎題揭示"
    ],
    "description": [
      "按线索、误导、验证与真相重构安排信息。",
      "Arrange information through clues, misdirection, verification and reconstruction.",
      "手掛かり・ミスリード・検証・真相再構築で情報を配置します。",
      "按線索、誤導、驗證與真相重構安排資訊。"
    ]
  },
  {
    "id": "nonlinear",
    "group": "pace",
    "label": [
      "非线性时间",
      "Nonlinear time",
      "非線形時間",
      "非線性時間"
    ],
    "description": [
      "用闪回、闪前或碎片重排时间，但保持因果可追踪。",
      "Reorder time with flashbacks, flashforwards or fragments while keeping causality traceable.",
      "回想・予示・断片で時間を組み替え、因果は追跡可能に保ちます。",
      "用閃回、閃前或碎片重排時間，但保持因果可追蹤。"
    ]
  },
  {
    "id": "parallel",
    "group": "pace",
    "label": [
      "平行线交叉",
      "Parallel storylines",
      "並行物語",
      "平行線交叉"
    ],
    "description": [
      "多条时空或人物线交替推进，在主题或事件节点汇合。",
      "Alternate character or timeline threads that converge thematically or causally.",
      "人物・時間線を交互に進め、主題または事件で収束させます。",
      "多條時空或人物線交替推進，在主題或事件節點匯合。"
    ]
  },
  {
    "id": "episodic",
    "group": "format",
    "label": [
      "单元剧结构",
      "Episodic series",
      "エピソード型",
      "單元劇結構"
    ],
    "description": [
      "每集有独立目标与回报，同时持续推进季级主线。",
      "Give each episode a goal and payoff while advancing the season arc.",
      "各話に目標と決着を置きつつシーズン軸を進めます。",
      "每集有獨立目標與回報，同時持續推進季級主線。"
    ]
  },
  {
    "id": "procedural",
    "group": "format",
    "label": [
      "程序剧",
      "Procedural",
      "プロシージャル",
      "程序劇"
    ],
    "description": [
      "以稳定任务流程承载每集案件，并维护持续人物关系。",
      "Use a repeatable case process while maintaining continuing relationships.",
      "反復可能な事件手順を軸に継続する人物関係を保ちます。",
      "以穩定任務流程承載每集案件，並維護持續人物關係。"
    ]
  },
  {
    "id": "slice_of_life",
    "group": "format",
    "label": [
      "生活流",
      "Slice of life",
      "日常系",
      "生活流"
    ],
    "description": [
      "用日常细节、自然对白和微小变化承载成长。",
      "Carry growth through everyday detail, natural dialogue and subtle change.",
      "日常の細部、自然な会話、小さな変化で成長を描きます。",
      "用日常細節、自然對白和微小變化承載成長。"
    ]
  },
  {
    "id": "documentary",
    "group": "format",
    "label": [
      "纪实叙事",
      "Documentary",
      "ドキュメンタリー",
      "紀實敘事"
    ],
    "description": [
      "以事实感、观察视角、时间地点信息和克制旁白组织。",
      "Use factual texture, observation, time/place context and restrained narration.",
      "事実感、観察視点、時刻・場所、抑制された語りで構成します。",
      "以事實感、觀察視角、時間地點資訊和克制旁白組織。"
    ]
  },
  {
    "id": "anthology",
    "group": "format",
    "label": [
      "选集式",
      "Anthology",
      "アンソロジー",
      "選集式"
    ],
    "description": [
      "各集故事相对独立，以主题、世界观或母题保持统一。",
      "Keep episodes independent while unifying them through theme, world or motif.",
      "各話を独立させ、主題・世界・モチーフで統一します。",
      "各集故事相對獨立，以主題、世界觀或母題保持統一。"
    ]
  },
  {
    "id": "circular",
    "group": "format",
    "label": [
      "环形回响",
      "Circular / bookend",
      "円環・ブックエンド",
      "環形回響"
    ],
    "description": [
      "结尾回到开场意象或状态，以变化后的意义完成闭环。",
      "Return to an opening image or state, now transformed in meaning.",
      "冒頭の像や状態に戻り、変化した意味で円環を閉じます。",
      "結尾回到開場意象或狀態，以變化後的意義完成閉環。"
    ]
  },
  {
    "id": "custom",
    "group": "personal",
    "label": [
      "自定义叙事方式",
      "Custom narrative",
      "カスタム語り",
      "自訂敘事方式"
    ],
    "description": [
      "输入自己的结构、节奏、视角与禁忌。",
      "Define your own structure, pacing, viewpoint and exclusions.",
      "独自の構成・テンポ・視点・禁止事項を入力します。",
      "輸入自己的結構、節奏、視角與禁忌。"
    ]
  }
];
const newCard=(kind:CardKind,language:Production["language"]):ProductionCard=>({id:crypto.randomUUID(),name:CARD_DEFAULT_NAMES[language][kind]+" ",description:"",notes:"",asset_ids:[],locked:true,
  subject_id:null,owner_card_id:null,character_card_id:null,voice_card_id:null,voice_id:"",language,pace:"",image_analysis:"",image_generation_prompt:""});

export default function ProductionStudio({project,onOpenProject,onStudio}:{
  project:Project; onOpenProject:(id:string)=>Promise<void>; onStudio:(target?:"connections")=>void;
}) {
  const {language:uiLanguage,text:uiText}=useUiLanguage();
  const t=(zh:string,en:string,ja:string,tw=zh)=>uiText({"zh-CN":zh,"zh-TW":tw,en,ja});
  const l4=(value:Localized4)=>localText(uiLanguage,{"zh-CN":value[0],en:value[1],ja:value[2],"zh-TW":value[3]});
  const visualOptions=()=>VISUAL_STYLE_GROUPS.map(group=><optgroup key={group.id} label={l4(group.label)}>{VISUAL_STYLES.filter(item=>item.group===group.id).map(item=><option key={item.id} value={item.id}>{l4(item.label)}</option>)}</optgroup>);
  const narrativeOptions=()=>NARRATIVE_STYLE_GROUPS.map(group=><optgroup key={group.id} label={l4(group.label)}>{NARRATIVE_STYLES.filter(item=>item.group===group.id).map(item=><option key={item.id} value={item.id}>{l4(item.label)}</option>)}</optgroup>);
  const visualDescription=(id:string)=>l4(VISUAL_STYLES.find(item=>item.id===id)?.description||VISUAL_STYLES[0].description);
  const narrativeDescription=(id:string)=>l4(NARRATIVE_STYLES.find(item=>item.id===id)?.description||NARRATIVE_STYLES[0].description);
  const cardMeta=useMemo(()=>Object.fromEntries(CARD_KINDS.map(kind=>[kind,{
    title:localText(uiLanguage,CARD_META[kind].title),hint:localText(uiLanguage,CARD_META[kind].hint),upload:localText(uiLanguage,CARD_META[kind].upload),
  }])) as Record<CardKind,{title:string;hint:string;upload:string}>,[uiLanguage]);
  const selectionLabels=useMemo<Record<SelectableCardKind,string>>(()=>({
    characters:t("角色","Characters","人物","角色"),wardrobe:t("服装","Wardrobe","衣装","服裝"),props:t("道具","Props","小道具","道具"),
    environments:t("环境","Environment","環境","環境"),voices:t("声线","Voices","声","聲線"),
  }),[uiLanguage]);
  const [items,setItems]=useState<Summary[]>([]);
  const [projectQuery,setProjectQuery]=useState("");
  const [projectPage,setProjectPage]=useState(0);
  const [productionPage,setProductionPage]=useState<ProductionPage>("projects");
  const [production,setProduction]=useState<Production|null>(null);
  const [draft,setDraft]=useState(()=>blank(project));
  const [episodeDurationEdit, setEpisodeDurationEdit] = useState<EpisodeDurationParts | null>(null);
  const episodeDurationId = useId();
  const [busy,setBusy]=useState("");
  const busyRef=useRef(false);
  const pauseRequestedRef=useRef(false);
  const [taskStateBusy,setTaskStateBusy]=useState(false);
  const [error,setError]=useState("");
  const [notice,setNotice]=useState("");
  const [models,setModels]=useState<string[]>([]);
  const [imageInventory,setImageInventory]=useState<any>(null);
  const [videoWorkflows,setVideoWorkflows]=useState<VideoWorkflow[]>([]);
  const [imageModel,setImageModel]=useState(()=>localStorage.getItem("h3.production.imageModel")||"z_image_turbo_bf16.safetensors");
  const [keyframeSuggestions,setKeyframeSuggestions]=useState<{segment_id:string;index:number;reason:string;prompt:string}[]>([]);
  const [autoKeyframeSuggestions,setAutoKeyframeSuggestions]=useState<{segment_id:string;index:number;reason:string;prompt:string}[]>([]);
  const [cardKind,setCardKind]=useState<CardKind>("characters");
  const [openCardId,setOpenCardId]=useState<string|null>(null);
  const [collections,setCollections]=useState<CardCollection[]>([]);
  const [selectedCollection,setSelectedCollection]=useState("");
  const [cardSetQuery,setCardSetQuery]=useState("");
  const [openCardSetId,setOpenCardSetId]=useState<string|null>(null);
  const [cardSetDetails,setCardSetDetails]=useState<Record<string,CardCollectionDetail>>({});
  const [openEpisodeId,setOpenEpisodeId]=useState<string|null>(null);
  const [openSegmentId,setOpenSegmentId]=useState<string|null>(null);
  const [selectedSegmentIds,setSelectedSegmentIds]=useState<string[]>([]);
  const [selectedQualityRunIds,setSelectedQualityRunIds]=useState<string[]>([]);
  const [outputs,setOutputs]=useState<ProductionOutputs|null>(null);
  const [outputsLoading,setOutputsLoading]=useState(false);
  const [merging,setMerging]=useState(false);
  const [bulkAction,setBulkAction]=useState<""|"prompts"|"redo-prompts"|"videos"|"redo-videos"|"selected"|"all"|"full"|"regenerate-all">("");
  const autoMergeAttempt=useRef("");
  const automation=outputs?.automation;
  const automationActive=automation?.status==="running"||automation?.status==="retrying";
  const cardPlanningNeedsRetry=!!production?.card_planner_warning&&!production?.card_plan_source_hash;
  const authoredTimingNeedsUpdate=authoredTimingNeedsReplan(production);
  const updateTimedStoryboardLabel=t("按原时码更新分镜并继续","Replan with source timing & continue","原稿の時刻で再計画して続行","依原時碼更新分鏡並繼續");
  const needsEpisodeContinuation=useMemo(
    ()=>productionNeedsEpisodeContinuation(production,outputs),
    [production,outputs],
  );
  const outputsNeedPolling=automationActive||(outputs?.active_jobs||0)>0||
    outputs?.quality_batch?.status==="running"||merging;
  const totalSeconds=useMemo(()=>production?.segments.reduce((n,s)=>n+s.duration,0)||0,[production?.segments]);
  const storedEpisodeMinutes = production?.episode_minutes ?? draft.episode_minutes;
  const episodeDurationParts = episodeDurationEdit ?? splitEpisodeDuration(Math.round(storedEpisodeMinutes * 60));
  const editedEpisodeSeconds = episodeDurationEdit && parseEpisodeDurationParts(episodeDurationEdit);
  const episodeDurationInvalid = episodeDurationEdit !== null && editedEpisodeSeconds === null;
  const episodeDurationError = t(
    "请填写整数，秒数为 0–59，总时长为 30 秒到 180 分钟。",
    "Use whole numbers, with 0–59 in the seconds field and a total from 30 seconds to 180 minutes.",
    "整数を入力してください。秒は0〜59、合計は30秒〜180分です。",
    "請填寫整數，秒數為 0–59，總時長為 30 秒到 180 分鐘。",
  );
  const currentEpisodeTiming = episodeTiming(editedEpisodeSeconds === null ? storedEpisodeMinutes : editedEpisodeSeconds / 60);
  const pasteEpisodeDuration = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text").normalize("NFKC").trim();
    if (/^\d*$/.test(pasted)) return;
    const seconds = parseEpisodeDuration(pasted);
    if (seconds === null) return;
    event.preventDefault();
    setEpisodeDurationEdit(splitEpisodeDuration(seconds));
  };
  const renderEpisodeDurationField = (showAuthoredTiming = false) => (
    <fieldset className="production-episode-duration" data-invalid={episodeDurationInvalid}>
      <legend>{t("单集目标时长", "Target duration per episode", "1話の目標時間", "單集目標時長")}</legend>
      <div className="production-episode-duration-parts">
        {([
          ["minutes", t("分", "min", "分", "分"), t("分钟", "Minutes", "分数", "分鐘")],
          ["seconds", t("秒", "sec", "秒", "秒"), t("秒数", "Seconds", "秒数", "秒數")],
        ] as const).map(([part, unit, label]) => (
          <label key={part}>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={episodeDurationParts[part]}
              onChange={event => {
                const value = event.currentTarget.value;
                setEpisodeDurationEdit(current => ({ ...(current ?? episodeDurationParts), [part]: value }));
              }}
              onPaste={pasteEpisodeDuration}
              aria-label={label}
              aria-describedby={`${episodeDurationId}-hint`}
              aria-invalid={episodeDurationInvalid}
            />
            <span>{unit}</span>
          </label>
        ))}
      </div>
      <small id={`${episodeDurationId}-hint`}>
        {episodeDurationInvalid ? episodeDurationError : showAuthoredTiming ? t(
          "原稿有明确时码时，优先按原稿规划。", "Explicit screenplay timecodes take priority.",
          "脚本にタイムコードがある場合はそちらを優先します。", "原稿有明確時碼時，優先按原稿規劃。",
        ) : null}
      </small>
    </fieldset>
  );
  const currentEpisodeForPlan=production?.episodes.find(episode=>episode.index===production.current_episode)||production?.episodes[0];
  const ready=production?.segments.filter(s=>s.status==="ready").length||0;
  const stale=production?.segments.filter(s=>s.status==="stale").length||0;
  const legacyUpgradeCount=outputs?.legacy_upgrade_count||0;
  const legacyUnreviewedCount=outputs?.legacy_unreviewed_count||0;
  const blockingStaleCount=outputs?.blocking_stale_count??Math.max(0,stale-legacyUpgradeCount);
  const legacyOnlyReady=legacyUpgradeCount>0&&blockingStaleCount===0&&(outputs?.ready_count||0)===production?.segments.length;
  const legacyReviewRunning=outputs?.quality_batch?.status==="running";
  const selectedSegmentSet=useMemo(()=>new Set(selectedSegmentIds),[selectedSegmentIds]);
  const outputSegmentIds=useMemo(()=>outputs?.segments.map(row=>row.segment_id)||[],[outputs?.segments]);
  const allOutputSegmentsSelected=outputSegmentIds.length>0&&outputSegmentIds.every(id=>selectedSegmentSet.has(id));
  const qualityOverrideTargets=useMemo(()=>qualityAcceptanceTargets(outputs),[outputs]);
  const manualQualityTargets=useMemo(()=>qualityReviewTargets(outputs),[outputs]);
  const selectedQualityRunSet=useMemo(()=>new Set(selectedQualityRunIds),[selectedQualityRunIds]);
  const automationBlockedRows=automation?.blocked_segments||[];
  const qualityReviewKey=manualQualityTargets.map(item=>item.run_id).join("|");
  const selectedQualityAcceptanceCount=useMemo(()=>{
    const selected=new Set(selectedQualityRunIds);
    return qualityOverrideTargets.filter(item=>selected.has(item.run_id)).length;
  },[qualityOverrideTargets,selectedQualityRunIds]);
  const automationSnapshot=useMemo(
    ()=>productionAutomationSnapshot(automation,production?.segments,outputs,production?.auto_prompt_repair===true),
    [automation,production?.segments,outputs,production?.auto_prompt_repair],
  );
  const automationStageDetail=productionAutomationDetailText(
    automation?.stage_detail,
    automation?.stage,
    uiLanguage,
  );
  const automationStageTitle=(()=>{
    if(!automation||!automationSnapshot)return "";
    const clip=automationSnapshot.currentIndex;
    const total=automationSnapshot.total;
    if(automation.status==="retrying")return t("第 "+clip+"/"+total+" 段正在自动重试","Retrying clip "+clip+"/"+total,"クリップ "+clip+"/"+total+" を自動再試行中","第 "+clip+"/"+total+" 段正在自動重試");
    if(automation.stage==="prompts")return t("正在生成第 "+clip+"/"+total+" 段提示词","Building prompt for clip "+clip+"/"+total,"クリップ "+clip+"/"+total+" のプロンプトを生成中","正在生成第 "+clip+"/"+total+" 段提示詞");
    if(automation.stage==="videos")return t("正在渲染第 "+clip+"/"+total+" 段视频","Rendering clip "+clip+"/"+total,"クリップ "+clip+"/"+total+" の映像を生成中","正在渲染第 "+clip+"/"+total+" 段影片");
    if(automation.stage==="quality")return clip?t("正在质检第 "+clip+"/"+total+" 段","Reviewing clip "+clip+"/"+total,"クリップ "+clip+"/"+total+" を品質検査中","正在質檢第 "+clip+"/"+total+" 段"):t("正在质检刚完成的视频","Reviewing the completed take","完成した映像を品質検査中","正在質檢剛完成的影片");
    if(automation.stage==="merge")return t("正在自动合并当前成片","Assembling the current cut automatically","現在の映像を自動結合中","正在自動合併目前成片");
    return t("正在核对本集缺失内容","Checking missing episode work","未完了の作業を確認中","正在核對本集缺失內容");
  })();
  const automationStageHint=(()=>{
    if(!automation)return "";
    if(automation.status==="retrying")return t("连接或任务暂时不可用，系统会在安全间隔后继续，不会重复提交同一个视频。","The connection or job is temporarily unavailable. Studio will resume after a safe delay without submitting the same video twice.","接続または処理が一時的に利用できません。安全な間隔の後、同じ映像を重複送信せず再開します。","連線或任務暫時不可用，系統會在安全間隔後繼續，不會重複提交同一個影片。");
    if(automationBlockedRows.length)return t(
      "已有 "+automationBlockedRows.length+" 段因技术原因暂未完成；后台仍在继续其余片段，结束后统一列出原因。",
      automationBlockedRows.length+" clip(s) remain unfinished for technical reasons; the remaining clips are continuing and the reasons will be listed at the end.",
      automationBlockedRows.length+" 件は技術的な理由で未完了です。残りは続行し、最後に理由をまとめて表示します。",
      "已有 "+automationBlockedRows.length+" 段因技術原因暫未完成；背景仍在繼續其餘片段，結束後統一列出原因。"
    );
    if(automation.stage==="prompts")return production.auto_prompt_repair?t("正在完成镜头契约、角色空间、对白与声线检查，并生成视频提示词；通过生成前质检后才会提交 ComfyUI，可安全修复的问题最多自动处理两轮。","Checking the shot contract, cast planes, dialogue and voices while building the video prompt. Only prompts that pass pre-render QC are submitted to ComfyUI; safe defects may be repaired automatically up to twice.","ショット契約・人物空間・台詞・音声を確認しながら映像プロンプトを生成しています。生成前検査を通過したものだけをComfyUIへ送り、安全に直せる問題は最大2回自動修正します。","正在完成鏡頭契約、角色空間、對白與聲線檢查，並生成影片提示詞；通過生成前質檢後才會提交 ComfyUI，可安全修復的問題最多自動處理兩輪。"):t("提示词快速模式已开启：每段只生成一次，跳过自动质检与修复，然后直接进入视频渲染。","Prompt fast mode is on: each prompt is generated once, automatic review and repair are skipped, and rendering continues immediately.","プロンプト高速モードです。各プロンプトを1回だけ生成し、自動検査と修正を省略して映像生成へ進みます。","提示詞快速模式已開啟：每段只生成一次，略過自動質檢與修復，然後直接進入影片渲染。");
    if(automation.stage==="videos")return t("ComfyUI 正在生成视频；可以切换页面或刷新，后台任务和已经完成的内容不会丢失。","ComfyUI is rendering. You may change pages or refresh; the durable job and completed work are preserved.","ComfyUIで生成中です。ページ移動や更新をしても、バックグラウンド処理と完成済み内容は保持されます。","ComfyUI 正在生成影片；可以切換頁面或重新整理，背景任務和已完成內容不會遺失。");
    if(automation.stage==="quality")return t("正在检查角色、画面、道具和连续性；完成后自动继续下一段。不合格版本只等待你决定，不会覆盖已采用视频。","Checking cast, image, props and continuity. The next clip starts automatically. Rejected takes wait for your decision and never replace adopted video.","人物・画面・小道具・連続性を検査中です。完了後は次のクリップへ自動進行します。不合格テイクは判断待ちとなり、採用済み映像を置き換えません。","正在檢查角色、畫面、道具和連續性；完成後自動繼續下一段。不合格版本只等待你決定，不會覆蓋已採用影片。");
    if(automation.stage==="merge")return t("全部可用片段正在按分镜顺序合并，完成后会保存到项目成片目录。","All usable clips are being joined in storyboard order and saved to the project film folder.","使用可能な全クリップを絵コンテ順に結合し、作品フォルダーへ保存します。","全部可用片段正在按分鏡順序合併，完成後會儲存到專案成片目錄。");
    return t("系统正在核对缺失的提示词和视频，然后从第一个未完成项继续；视频质检稍后由你手动启动。","Studio is locating missing prompts and videos, then resumes from the first unfinished item. Video QC is started manually afterward.","不足しているプロンプトと映像を確認し、最初の未完了項目から再開します。映像検査は完了後に手動で開始します。","系統正在核對缺失的提示詞和影片，然後從第一個未完成項繼續；影片質檢稍後由你手動啟動。");
  })();
  const automationAttentionText=automationBlockedRows.length?t(
    "其余分镜已经继续完成；目前有 "+automationBlockedRows.length+" 段因技术原因未完成。请查看原因并再次继续："+automationBlockedRows.slice(0,6).map(row=>row.index+" "+row.title+"："+row.reason).join("；"),
    "The remaining clips continued. "+automationBlockedRows.length+" clip(s) remain unfinished for technical reasons. Review the reason and resume: "+automationBlockedRows.slice(0,6).map(row=>row.index+" "+row.title+": "+row.reason).join("; "),
    "残りのクリップは続行しました。技術的な理由で "+automationBlockedRows.length+" 件が未完了です。理由を確認して再開してください："+automationBlockedRows.slice(0,6).map(row=>row.index+" "+row.title+"："+row.reason).join("；"),
    "其餘分鏡已繼續完成；目前有 "+automationBlockedRows.length+" 段因技術原因未完成。請查看原因並再次繼續："+automationBlockedRows.slice(0,6).map(row=>row.index+" "+row.title+"："+row.reason).join("；")
  ):automation?.stage==="quality"&&qualityOverrideTargets.length?t(
    "生成后质检有 "+qualityOverrideTargets.length+" 个不合格版本等待你决定。它们没有被采用，也不会自动重做。请到“视频一览与输出”逐项查看；可勾选后批量判定合格，或单独批准修复并重做。",
    qualityOverrideTargets.length+" rejected post-render takes need your decision. They were not adopted or rerendered. Review them in Project videos and output, then batch-accept selected takes or approve individual repairs.",
    "生成後の品質検査で不合格となった "+qualityOverrideTargets.length+" 件が判断待ちです。自動採用・再生成はされません。「プロジェクト映像と出力」で確認し、選択分を一括承認するか、個別の修正再生成を承認してください。",
    "生成後質檢有 "+qualityOverrideTargets.length+" 個不合格版本等待你決定。它們沒有被採用，也不會自動重做。請到「影片一覽與輸出」逐項查看；可勾選後批量判定合格，或單獨批准修復並重做。"
  ):automation?.last_error;
  const updateCandidateIds=useMemo(()=>production?.segments.filter(segment=>
    segment.status==="stale"||!!segment.stale_reasons?.length||
    !!outputs?.segments.find(row=>row.segment_id===segment.id)?.legacy_upgrade
  ).map(segment=>segment.id)||[],[production?.segments,outputs?.segments]);
  const overviewKind=OVERVIEW_CARD_KINDS.includes(cardKind as OverviewCardKind)?cardKind as OverviewCardKind:null;
  const filteredItems=useMemo(()=>{const query=projectQuery.trim().toLocaleLowerCase();return query?items.filter(item=>item.title.toLocaleLowerCase().includes(query)):items;},[items,projectQuery]);
  const filteredCollections=useMemo(()=>{const query=cardSetQuery.trim().toLocaleLowerCase();return query?collections.filter(item=>item.name.toLocaleLowerCase().includes(query)):collections;},[collections,cardSetQuery]);
  const projectPages=Math.max(1,Math.ceil(filteredItems.length/12));
  const shownItems=useMemo(()=>{
    const page=filteredItems.slice(projectPage*12,projectPage*12+12);
    const current=items.find(item=>item.id===production?.id);
    return current&&!page.some(item=>item.id===current.id)?[current,...page]:page;
  },[filteredItems,items,production?.id,projectPage]);
  useEffect(()=>setProjectPage(0),[projectQuery]);
  useEffect(()=>setNotice(""),[uiLanguage]);
  useEffect(()=>{if(projectPage>=projectPages)setProjectPage(projectPages-1);},[projectPage,projectPages]);
  useEffect(()=>setSelectedSegmentIds([]),[production?.id]);
  useEffect(()=>setSelectedQualityRunIds([]),[production?.id]);
  useEffect(()=>setSelectedSegmentIds(current=>{
    const existing=new Set(production?.segments.map(segment=>segment.id)||[]);
    const next=current.filter(id=>existing.has(id));
    return next.length===current.length?current:next;
  }),[production?.segments]);
  useEffect(()=>{
    if(productionPage!=="output")return;
    const selected=new Set(selectedSegmentIds);
    const next=manualQualityTargets.filter(item=>selected.has(item.segment_id)).map(item=>item.run_id);
    setSelectedQualityRunIds(current=>current.length===next.length&&current.every((id,index)=>id===next[index])?current:next);
  },[productionPage,selectedSegmentIds,qualityReviewKey]);

  const refreshList=async()=>setItems(await api("/productions"));
  const refreshCollections=async()=>setCollections(await api("/card-collections"));
  const refreshVideoWorkflows=async()=>setVideoWorkflows(await api("/video-workflows"));
  const refreshImageModels=async()=>{const x=await api("/assets/generators") as any;const available:string[]=x.models||[];
    const selected=available.includes(imageModel)?imageModel:(available.includes(x.default_model)?x.default_model:(available[0]||imageModel));
    setImageInventory(x);setModels(available);setImageModel(selected);
    if(available.includes(selected))localStorage.setItem("h3.production.imageModel",selected);
    return {inventory:x,models:available,model:selected};};
  const resolveImageModel=async()=>{
    if(models.includes(imageModel))return imageModel;
    const refreshed=await refreshImageModels();
    if(refreshed.models.includes(refreshed.model))return refreshed.model;
    throw new Error(t("没有检测到可用的本地生图工作流。请确认 ComfyUI 已启动且模型完整。","No usable local image workflow was detected. Make sure ComfyUI is running and the required models are installed.","利用可能なローカル画像ワークフローが見つかりません。ComfyUIの起動とモデルを確認してください。","沒有偵測到可用的本地生圖工作流。請確認 ComfyUI 已啟動且模型完整。"));
  };
  const chooseImageModel=(value:string)=>{setImageModel(value);localStorage.setItem("h3.production.imageModel",value);};
  useEffect(()=>{void refreshList();void refreshCollections();void refreshImageModels().catch(()=>{});void refreshVideoWorkflows();},[]);
  useEffect(()=>{if(!production){setDraft(blank(project));setEpisodeDurationEdit(null);}},[project.id]);
  useEffect(()=>{pauseRequestedRef.current=production?.task_state==="paused";},[production?.id,production?.task_state]);

  const timeoutMessage=()=>t(
    "Studio 的连接等待超时，自动核对暂时无法确认最终状态。请保持 H3 Studio 运行；项目已重新读取，稍后可安全地从缺失处继续。",
    "The Studio connection timed out and automatic reconciliation could not confirm a final state. Keep H3 Studio running; the project was reloaded and can later resume safely from missing work.",
    "Studioへの接続がタイムアウトし、自動照合でも最終状態を確認できませんでした。H3 Studioを起動したままにしてください。プロジェクトは再読込済みで、後から不足分だけ安全に再開できます。",
    "Studio 連線等待逾時，自動核對暫時無法確認最終狀態。請保持 H3 Studio 執行；專案已重新讀取，稍後可安全地從缺失處繼續。"
  );
  const reconcileAfterTimeout=async(id=production?.id)=>{
    if(!id)return null;
    try{
      const [current,overview]=await Promise.all([
        api("/productions/"+id) as Promise<Production>,
        api("/productions/"+id+"/outputs") as Promise<ProductionOutputs>,
      ]);
      setProduction(current);setDraft(current);setOutputs(overview);
      return {production:current,overview};
    }catch{return null;}
  };
  const monitorTimedOutRequest=async(id=production?.id)=>{
    if(!id)return {kind:"idle" as TimeoutRecoveryKind,snapshot:null,error:"",confirmed:false};
    let failedChecks=0;
    // Local planning can legitimately outlive the browser request by many
    // minutes. Keep reconciling long enough for the largest observed local
    // plans, while continuing to expose the server's live stage to the user.
    for(let attempt=0;attempt<600;attempt++){
      const snapshot=await reconcileAfterTimeout(id);
      let connection:{busy?:boolean;stage?:string;error?:string|null}|null=null;
      try{
        connection=await api("/connections",undefined,undefined,"GET",{timeoutMs:15000}) as typeof connection;
        failedChecks=0;
      }catch{failedChecks+=1;}
      const kind=timeoutRecoveryKind(connection,snapshot?.overview);
      if(kind==="automation"||kind==="video"||kind==="quality")return {kind,snapshot,error:"",confirmed:true};
      if(kind==="idle"){
        if(connection||failedChecks>=4){
          await refreshList().catch(()=>{});
          return {kind,snapshot,error:connection?.stage==="needs attention"?connection.error||"":"",confirmed:!!connection};
        }
      }else{
        setBusy(t(
          "连接已超时，但服务器仍在处理 · "+(connection?.stage||"AI 正在工作"),
          "Connection timed out, but the server is still working · "+(connection?.stage||"AI is working"),
          "接続はタイムアウトしましたが、サーバーは処理中です・"+(connection?.stage||"AI処理中"),
          "連線已逾時，但伺服器仍在處理 · "+(connection?.stage||"AI 正在工作")
        ));
      }
      await sleep(3000);
    }
    return {kind:"idle" as TimeoutRecoveryKind,snapshot:await reconcileAfterTimeout(id),error:"",confirmed:false};
  };
  const runFullPreparationStep=async(
    step:FullRunPreparationStep,id:string,request:()=>Promise<Production>,
  )=>{
    try{
      const result=await request();
      if(step==="cards"&&!fullRunPreparationComplete(step,result)&&result.card_planner_warning){
        // The endpoint intentionally returns the preserved project with a
        // durable failure marker.  Publish that state before throwing so the
        // button and alert immediately switch to retry mode without a reload.
        setProduction(result);setDraft(result);
        throw new Error(result.card_planner_warning);
      }
      return result;
    }
    catch(error){
      if(!(error instanceof ApiTimeoutError))throw error;
      setBusy(t(
        "前端等待超时，服务器仍在处理；完成后将自动继续下一步…",
        "The browser wait timed out; the server is still working and the next step will resume automatically…",
        "画面の待機はタイムアウトしました。サーバー完了後に次の工程を自動再開します…",
        "前端等待逾時，伺服器仍在處理；完成後將自動繼續下一步…"
      ));
      const recovered=await monitorTimedOutRequest(id);
      if(recovered.error)throw new Error(recovered.error);
      let settled=recovered.snapshot;
      // The shared AI lock is released just before the endpoint performs its
      // final atomic project save. If the idle check lands in that tiny gap,
      // poll the saved project briefly instead of declaring the completed
      // request missing or submitting it a second time.
      if(recovered.confirmed&&recovered.kind==="idle"){
        for(let attempt=0;attempt<20&&!fullRunPreparationComplete(step,settled?.production);attempt++){
          await sleep(500);
          settled=await reconcileAfterTimeout(id)||settled;
        }
      }
      const refreshed=settled?.production;
      if(recovered.confirmed&&recovered.kind==="idle"&&refreshed&&
          fullRunPreparationComplete(step,refreshed)){
        setProduction(refreshed);setDraft(refreshed);
        if(settled?.overview)setOutputs(settled.overview);
        setNotice(t(
          "超时步骤已由服务器完成，一键流程正在自动继续。",
          "The timed-out server step completed; the one-click run is continuing automatically.",
          "タイムアウトした工程がサーバーで完了し、一括処理を自動継続しています。",
          "逾時步驟已由伺服器完成，一鍵流程正在自動繼續。"
        ));
        return refreshed;
      }
      if(step==="cards"&&refreshed?.card_planner_warning){
        throw new Error(refreshed.card_planner_warning);
      }
      throw new Error(timeoutMessage());
    }
  };
  const run=async(label:string,fn:()=>Promise<void>)=>{
    if(busyRef.current)return;busyRef.current=true;setBusy(label);setError("");setNotice("");
    try{await fn();}catch(e){
      if(e instanceof ApiTimeoutError){
        setBusy(t("正在自动核对后台任务…","Reconciling the background task…","バックグラウンド処理を自動確認中…","正在自動核對背景任務…"));
        const recovered=await monitorTimedOutRequest();
        if(recovered.error)setError(t(
          "后台任务结束，但服务器报告失败：",
          "The background task ended with a server error: ",
          "バックグラウンド処理は終了しましたが、サーバーエラーが報告されました：",
          "背景任務已結束，但伺服器回報失敗："
        )+recovered.error);
        else if(recovered.kind==="automation")setNotice(t(
          "前端等待超时，但后台一键任务已确认运行；无需重按，页面会继续自动刷新进度。",
          "The browser wait timed out, but the background episode run is confirmed active. Do not submit it again; progress will continue refreshing automatically.",
          "画面の待機はタイムアウトしましたが、バックグラウンド処理は実行中です。再送は不要で、進捗は自動更新されます。",
          "前端等待逾時，但背景一鍵任務已確認執行；無需重按，頁面會繼續自動重新整理進度。"
        ));
        else if(recovered.kind==="video"||recovered.kind==="quality")setNotice(t(
          "请求已进入后台处理，页面会自动更新结果，无需重复点击。",
          "The request is running in the background. Results will refresh automatically; do not submit it again.",
          "処理はバックグラウンドで進行中です。結果は自動更新されるため、再送は不要です。",
          "請求已進入背景處理，頁面會自動更新結果，無需重複點擊。"
        ));
        else if(recovered.snapshot)setNotice(t(
          "服务器后台处理已经结束，项目与结果已自动刷新。",
          "The server-side work has finished, and the project and results were refreshed automatically.",
          "サーバー側の処理が終了し、プロジェクトと結果を自動更新しました。",
          "伺服器背景處理已結束，專案與結果已自動重新整理。"
        ));
        else setNotice(timeoutMessage());
      }
      else setError((e as Error).message);
    }finally{busyRef.current=false;setBusy("");}
  };
  const focusCardLibrary=()=>requestAnimationFrame(()=>requestAnimationFrame(()=>
    document.getElementById("production-card-library")?.scrollIntoView({behavior:"smooth",block:"start"})));
  const episodeMinutesForSave = (storedMinutes: number) => {
    if (episodeDurationInvalid) throw new Error(episodeDurationError);
    return editedEpisodeSeconds === null ? storedMinutes : editedEpisodeSeconds / 60;
  };
  const create=async(focusCards=false)=>{
    const value=await api("/productions",{...draft,episode_minutes:episodeMinutesForSave(draft.episode_minutes),source_project:project});
    setEpisodeDurationEdit(null);
    setProduction(value);setDraft(value);setKeyframeSuggestions([]);setAutoKeyframeSuggestions([]);await refreshList();
    setNotice(focusCards?t("制作项目已建立。请先完善资产卡，再进行智能拆分。","Production created. Complete the asset cards, then plan with AI.","制作プロジェクトを作成しました。素材カードを整えてからAIで分割してください。","製作專案已建立。請先完善資產卡，再進行智慧拆分。"):t("制作项目已建立。现在可以智能拆分。","Production created. It is ready for AI planning.","制作プロジェクトを作成しました。AIで分割できます。","製作專案已建立。現在可以智慧拆分。"));
    setProductionPage(focusCards?"assets":"script");
    if(focusCards)focusCardLibrary();
    return value as Production;
  };
  const save=async(value=production)=>{
    if(!value)return create();
    const next=await apiPatch("/productions/"+value.id,{
      title:value.title,brief:value.brief,style_bible:value.style_bible,
       language:value.language,prompt_version:value.prompt_version,auto_merge:true,auto_continue_previous:value.auto_continue_previous,auto_prompt_repair:value.auto_prompt_repair,auto_quality_review:false,
      video_aspect_ratio:value.video_aspect_ratio,video_resolution:value.video_resolution,video_quality:value.video_quality,video_steps:value.video_steps,
      auto_keyframes_enabled:value.auto_keyframes_enabled,auto_keyframe_model:value.auto_keyframe_model,
      character_bible:value.character_bible,continuity_notes:value.continuity_notes,
      series_voice_style:value.series_voice_style,
      visual_style_preset:value.visual_style_preset,visual_style_custom:value.visual_style_custom,narrative_style:value.narrative_style,narrative_style_custom:value.narrative_style_custom,narrative_notes:value.narrative_notes,
      episode_count:value.episode_count,episode_minutes:episodeMinutesForSave(value.episode_minutes),current_episode:value.current_episode,episodes:value.episodes,
      card_collection_id:value.card_collection_id,card_collection_name:value.card_collection_name,
      cards:value.cards,overview_asset_ids:value.overview_asset_ids,segments:value.segments});
    setEpisodeDurationEdit(current => current === episodeDurationEdit ? null : current);
    setProduction(next);setDraft(next);await refreshList();return next as Production;
  };
  const plan=(useAI:boolean)=>run(useAI?t("分析剧情并动态拆段","Analyse story and plan dynamic clips","物語を分析して動的に分割","分析劇情並動態拆段"):t("按本地规则动态拆段","Plan dynamic clips with local rules","ローカル規則で動的に分割","按本地規則動態拆段"),async()=>{
    const current=production?await save():await create();
    const next=await api("/productions/"+current.id+"/plan",{use_ai:useAI},undefined,undefined,{timeoutMs:900000});
    setProduction(next);setDraft(next);setKeyframeSuggestions([]);await refreshList();
    setNotice(next.planner==="local_ai"?t("本地 AI 已按本集目标总时长拆分，并为每段选择 5–15 秒时长。","Local AI matched the episode target and selected 5–15 seconds for each clip.","ローカルAIが話の目標尺に合わせ、各クリップを5〜15秒に設定しました。","本地 AI 已按本集目標總時長拆分，並為每段選擇 5–15 秒時長。"):t("已按你的选择使用本地规则建立可编辑草稿。","An editable local-rule draft was created as requested.","選択に従い、編集可能なローカルルール案を作成しました。","已依你的選擇使用本地規則建立可編輯草稿。"));
  });
  const planCards=()=>run(t("AI 分析剧本并补全文字卡","AI analyse script and complete text cards","AIで脚本を分析して文章カードを補完","AI 分析劇本並補全文字卡"),async()=>{
    const saved=await save();
    const next=await api("/productions/"+saved.id+"/cards/plan",{force:true},undefined,undefined,{timeoutMs:900000}) as Production;
    setProduction(next);setDraft(next);await refreshList();
    if(next.card_planner_warning)setNotice(next.card_planner_warning);
    else setNotice(t("AI 已从剧本补全缺少的文字卡。已有文字、图片和声音均已保留。","AI completed missing text cards from the script. Existing text, images and audio were preserved.","AIが脚本から不足する文章カードを補完しました。既存の文章・画像・音声は保持されています。","AI 已從劇本補全缺少的文字卡。已有文字、圖片和聲音均已保留。"));
  });
  const planEpisodes=(useAI:boolean)=>run(useAI?t("规划全部剧集","Plan all episodes","全エピソードを計画","規劃全部劇集"):t("本地规则划分剧集","Split episodes locally","ローカル規則で分割","本地規則劃分劇集"),async()=>{
    const saved=await save();
    const next=await api("/productions/"+saved.id+"/episodes/plan",{use_ai:useAI},undefined,undefined,{timeoutMs:900000}) as Production;
    setProduction(next);setDraft(next);setOpenEpisodeId(next.episodes[0]?.id||null);await refreshList();
    setNotice(next.episode_planner==="local_ai"?t("本地 AI 已规划全部剧集并建立每集出场/回归角色表。","Local AI planned every episode with cast and returning-character tracking.","ローカルAIが全話と登場・再登場人物を計画しました。","本地 AI 已規劃全部劇集並建立每集出場／回歸角色表。"):t("已按原文顺序建立剧集草案，可继续手动调整。","An ordered offline episode draft is ready for editing.","原文順のエピソード案を作成しました。","已按原文順序建立劇集草案，可繼續手動調整。"));
  });
  const planEpisodeClips=(episode:Episode)=>run(t("细分当前剧集","Plan current episode clips","現在話をクリップ化","細分目前劇集"),async()=>{
    if(!production)return;
    const saved=await save({...production,current_episode:episode.index});
    const next=await api("/productions/"+saved.id+"/plan",{use_ai:true},undefined,undefined,{timeoutMs:480000}) as Production;
    setProduction(next);setDraft(next);setKeyframeSuggestions([]);await refreshList();
    setProductionPage("storyboard");
    window.setTimeout(()=>document.getElementById("production-storyboards")?.scrollIntoView({behavior:"smooth",block:"start"}),100);
    const generated=next.segments.reduce((sum,item)=>sum+item.duration,0),target=Math.round(next.episode_minutes*60);
    setNotice(t("第 "+episode.index+" 集已按剧情拆成 "+next.segments.length+" 段，每段 5–15 秒；生成时长 "+generated+"/"+target+" 秒。","Episode "+episode.index+" is now "+next.segments.length+" story-driven clips of 5–15s; generated duration "+generated+"/"+target+"s.","第"+episode.index+"話を物語に沿って5〜15秒の"+next.segments.length+"クリップに分割しました。生成尺 "+generated+"/"+target+"秒。","第 "+episode.index+" 集已按劇情拆成 "+next.segments.length+" 段，每段 5–15 秒；生成時長 "+generated+"/"+target+" 秒。"));
  });
  const load=async(id:string,page:ProductionPage="script")=>{
    if(!id){startNewProduction();return;}
    setBusy(t("正在加载项目…","Loading project…","プロジェクトを読み込み中…","正在載入專案…"));
    setError("");setNotice("");setOutputs(null);
    try{
      const value=await api("/productions/"+id);setEpisodeDurationEdit(null);setProduction(value);setDraft(value);setKeyframeSuggestions([]);setAutoKeyframeSuggestions([]);setProductionPage(page);
    }catch(e){setError((e as Error).message);}
    finally{setBusy("");}
  };
  const startNewProduction=()=>{setEpisodeDurationEdit(null);setProduction(null);setDraft(blank(project));setKeyframeSuggestions([]);setAutoKeyframeSuggestions([]);setError("");setNotice("");setProductionPage("script");};
  const importCurrentStudioContent=()=>setDraft(current=>({
    ...current,
    title:project.title==="Untitled film"?"":project.title,
    brief:project.story.text||"",
    style_bible:Object.values(project.style||{}).filter(Boolean).join("；"),
    character_bible:project.subjects.map(subject=>subject.name+": "+(subject.description||"")).join("\n"),
  }));
  const updateField=(key:keyof Production,value:any)=>setProduction(p=>p?{...p,[key]:value}:p);
  const updateQuality=(value:Production["video_quality"])=>setProduction(p=>p?{...p,video_quality:value,video_steps:value==="lora8"?"auto":p.video_steps}:p);
  const updateEpisode=(id:string,key:keyof Episode,value:any)=>setProduction(p=>p?{...p,episodes:p.episodes.map(ep=>ep.id===id?{...ep,[key]:value}:ep)}:p);
  const toggleEpisodeCharacter=(episode:Episode,cardId:string)=>{
    const ids=episode.character_card_ids.includes(cardId)?episode.character_card_ids.filter(id=>id!==cardId):[...episode.character_card_ids,cardId];
    updateEpisode(episode.id,"character_card_ids",ids);
  };
  const updateSegment=(id:string,key:keyof Segment,value:any)=>setProduction(p=>p?{
    ...p,segments:p.segments.map(s=>s.id===id?{...s,[key]:value}:s)}:p);
  const reindexSegments=(segments:Segment[])=>segments.map((segment,index)=>({...segment,index:index+1}));
  const addSegment=(afterIndex?:number)=>setProduction(p=>{
    if(!p||p.segments.length>=64)return p;
    const at=afterIndex==null?p.segments.length:Math.min(p.segments.length,afterIndex+1);
    const segment:Segment={
      id:crypto.randomUUID(),index:at+1,title:t("新片段","New clip","新しいクリップ","新片段"),
      story:"",setting:"",action:"",ending:"",duration:5,
      duration_reason:t("人工新增；请按动作和对白需要调整为 5–15 秒。","Added manually; set 5–15 seconds to fit the action and dialogue.","手動追加。動作と台詞に合わせて5〜15秒に調整してください。","人工新增；請按動作和對白需要調整為 5–15 秒。"),
      dialogue:[],image_prompt:"",status:"unprepared",stale_reasons:[],keyframe_asset_ids:[],image_run_ids:[],
      prompt_direction:"",video_prompt:"",video_prompt_source:"",workflow_profile_id:"builtin",
      device_view:"auto",
      card_selection:{characters:[],wardrobe:[],props:[],environments:[],voices:[]},card_selection_source:"heuristic",
      selected_video_run_id:null,last_video_run_id:null,project_id:null,
    };
    const segments=[...p.segments];segments.splice(at,0,segment);
    setOpenSegmentId(segment.id);
    return {...p,segments:reindexSegments(segments)};
  });
  const moveSegment=(id:string,direction:-1|1)=>setProduction(p=>{
    if(!p)return p;
    const index=p.segments.findIndex(segment=>segment.id===id),target=index+direction;
    if(index<0||target<0||target>=p.segments.length)return p;
    const segments=[...p.segments];[segments[index],segments[target]]=[segments[target],segments[index]];
    return {...p,segments:reindexSegments(segments)};
  });
  const deleteSegment=(segment:Segment)=>{
    if(!window.confirm(t(
      "从本集删除第 "+segment.index+" 段“"+segment.title+"”？已生成的视频文件会保留，但不再进入本项目合片。",
      "Remove clip "+segment.index+" “"+segment.title+"”? Existing video files are kept but will no longer be included in this production.",
      "クリップ "+segment.index+"「"+segment.title+"」を削除しますか？生成済み映像ファイルは保持されますが、この作品の結合対象から外れます。",
      "從本集刪除第 "+segment.index+" 段「"+segment.title+"」？已生成的影片檔案會保留，但不再進入本專案合片。")))return;
    setProduction(p=>p?{...p,segments:reindexSegments(p.segments.filter(item=>item.id!==segment.id))}:p);
    if(openSegmentId===segment.id)setOpenSegmentId(null);
  };
  const updateDialogue=(segmentId:string,lineIndex:number,key:keyof Dialogue,value:any)=>setProduction(p=>p?{
    ...p,segments:p.segments.map(s=>s.id===segmentId?{...s,dialogue:s.dialogue.map((d,i)=>i===lineIndex?{...d,[key]:value}:d)}:s)}:p);
  const addDialogue=(segmentId:string)=>setProduction(p=>p?{...p,segments:p.segments.map(s=>s.id===segmentId?{
    ...s,dialogue:[...s.dialogue,{speaker:"",text:"",language:LANGUAGE_NAMES[p.language],voiceover:false}]}:s)}:p);
  const removeDialogue=(segmentId:string,lineIndex:number)=>setProduction(p=>p?{...p,segments:p.segments.map(s=>s.id===segmentId?{
    ...s,dialogue:s.dialogue.filter((_,i)=>i!==lineIndex)}:s)}:p);
  const updateCard=(kind:CardKind,id:string,key:keyof ProductionCard,value:any)=>setProduction(p=>p?{
    ...p,cards:{...p.cards,[kind]:p.cards[kind].map(card=>card.id===id?{...card,[key]:value}:card)}}:p);
  const addCard=(kind:CardKind)=>{const card=newCard(kind,production?.language||"zh-CN");setProduction(p=>p?{
    ...p,cards:{...p.cards,[kind]:[...p.cards[kind],card]}}:p);setOpenCardId(card.id);};
  const removeCard=(kind:CardKind,id:string)=>setProduction(p=>p?{
    ...p,cards:{...p.cards,[kind]:p.cards[kind].filter(card=>card.id!==id)}}:p);
  const unlinkCardAsset=(kind:CardKind,id:string,assetId:string)=>setProduction(p=>p?{
    ...p,cards:{...p.cards,[kind]:p.cards[kind].map(card=>card.id===id?{
      ...card,asset_ids:card.asset_ids.filter(value=>value!==assetId)}:card)}}:p);
  const unlinkOverviewAsset=(kind:OverviewCardKind)=>setProduction(p=>p?{
    ...p,overview_asset_ids:{...p.overview_asset_ids,[kind]:null}}:p);
  const uploadOverviewAsset=(kind:OverviewCardKind,file:File)=>run(t("上传总图","Upload overview","総覧画像を追加","上傳總圖"),async()=>{
    const saved=await save();
    const form=new FormData();form.append("file",file);
    const result=await api("/productions/"+saved.id+"/overviews/"+kind+"/asset",undefined,form,"POST",{timeoutMs:90000}) as {production:Production;asset:any};
    setProduction(result.production);setDraft(result.production);await refreshList();
    setNotice(t("总图已保存；当独立图缺失、同类项目较多或 9 张参考位不足时会自动优先调用。","Overview saved. It is used automatically when individual images are missing, the category is large, or the nine-reference budget is tight.","総覧画像を保存しました。個別画像不足・同種多数・9枚上限時に自動使用します。","總圖已儲存；獨立圖缺失、同類項目較多或 9 張參考位不足時會自動優先調用。"));
  });
  const uploadCardAsset=(kind:CardKind,card:ProductionCard,file:File)=>run(t("上传并绑定","Upload and bind ","アップロードして紐付け")+cardMeta[kind].title,async()=>{
    const saved=await save();
    const form=new FormData();form.append("file",file);
    const result=await api("/productions/"+saved.id+"/cards/"+kind+"/"+card.id+"/assets",undefined,form,"POST",{timeoutMs:90000}) as {production:Production;asset:any};
    let next=result.production;
    let styleAnalysisFailed="";
    if(kind==="styles"){
      try{
        const analysed=await api("/ai/analyse",{asset:{...result.asset,semantic_role:"style",role:"context",description:card.description}},undefined,undefined,{timeoutMs:300000}) as any;
        const observation=String(analysed?.observation?.observation||analysed?.observation||"").trim();
        if(observation){
          next={...next,cards:{...next.cards,styles:next.cards.styles.map(item=>item.id===card.id?{...item,image_analysis:[item.image_analysis,observation].filter(Boolean).join("\n").slice(0,6000)}:item)}};
          next=await apiPatch("/productions/"+next.id,{cards:next.cards}) as Production;
        }
      }catch(e){styleAnalysisFailed=(e as Error).message;}
    }
    setProduction(next);setDraft(next);await refreshList();
    if(kind==="styles")setNotice(styleAnalysisFailed?t("风格图已保存；当前本地视觉模型未完成分析。生成提示词时仍会把该图作为最高优先级风格上下文。","Style image saved. The local vision model could not analyse it now; prompt generation will still treat it as the highest-priority style context.","スタイル画像を保存しました。現在は視覚モデルで分析できませんでしたが、生成時には最優先のスタイル文脈として扱います。","風格圖已儲存；目前本地視覺模型未完成分析。生成提示詞時仍會把該圖作為最高優先級風格上下文。"):t("风格图已由本地视觉模型分析并保存；画面处理以图片分析为第一优先，文字预设只作补充。","The local vision model analysed and saved the style image. Its visual treatment now outranks text presets, which remain supporting guidance.","ローカル視覚モデルがスタイル画像を分析・保存しました。画像分析を最優先し、文章プリセットは補助として使います。","風格圖已由本地視覺模型分析並儲存；畫面處理以圖片分析為第一優先，文字預設只作補充。"));
    else setNotice(kind==="voices"?t("声线样本已绑定到角色卡；该角色说话时，干声主导音色与节奏，文字卡补充表演和禁忌。","The voice sample is bound to its character. When that character speaks, the clean sample leads vocal identity and cadence while the text card supplies acting and exclusions.","音声サンプルを人物に紐付けました。発話時はドライ音声を声質とリズムの基準にし、文章カードで演技と禁止事項を補います。","聲線樣本已綁定到角色卡；該角色說話時，乾聲主導音色與節奏，文字卡補充表演和禁忌。"):t("参考图已加入卡库；准备分镜时会按内容与 9 图上限自动选择。","The image is in the card library. Clip preparation selects it by content within the nine-image limit.","参照画像をカード庫に追加しました。クリップ準備時に内容と9画像上限に従って選択されます。","參考圖已加入卡庫；準備分鏡時會按內容與 9 圖上限自動選擇。"));
  });
  const cardImagePrompt=(current:Production,kind:CardKind,card:ProductionCard)=>{
    const subject={characters:"one character, exactly one individual",wardrobe:"the exact costume or garment",props:"one exact story prop",environments:"an empty location with no people"}[kind]||"one visual reference";
    const style=[current.style_bible,current.visual_style_custom].filter(Boolean).join(". ").slice(0,1200);
    return ["Production reference image for a consistent H3 film.","Depict "+subject+": "+card.name+".",
      card.description,card.notes,card.image_generation_prompt&&"Additional image-generation direction: "+card.image_generation_prompt,style&&"Visual style: "+style,
      "Preserve this card's identity and design. One coherent composition. No labels, lettering, collage, duplicates or extra characters."].filter(Boolean).join(" ").slice(0,6000);
  };
  const produceCardImage=async(current:Production,kind:CardKind,card:ProductionCard,modelOverride?:string):Promise<Production>=>{
    const activeImageModel=modelOverride||await resolveImageModel();
    const role={characters:"character",wardrobe:"wardrobe",props:"object",environments:"background"}[kind];
    if(!role)throw new Error("Only visual cards support image generation.");
    const runId=crypto.randomUUID();
    await api("/asset-runs",{request_id:runId,spec:{prompt:cardImagePrompt(current,kind,card),
      name:(current.title+" · "+card.name).slice(0,100),semantic_role:role,person_id:null,
      prompt_tag:"card-"+current.id.slice(0,8)+"-"+card.id.slice(0,8),model:activeImageModel,
      ...(kind==="environments"?productionKeyframeSize(current.video_aspect_ratio):{width:768,height:768}),
      seed:Math.floor(Math.random()*4294967296)}},undefined,"POST",{timeoutMs:90000});
    for(let attempt=0;attempt<600;attempt++){
      const state=await api("/asset-runs/"+runId) as any;
      if(state.status==="succeeded"){
        const result=await api("/productions/"+current.id+"/cards/"+kind+"/"+card.id+"/image/attach",{run_id:runId}) as {production:Production};
        setProduction(result.production);setDraft(result.production);return result.production;
      }
      if(["failed","cancelled","paused","uncertain"].includes(state.status))throw new Error(state.error||"Local image generation needs attention.");
      await sleep(1500);
    }
    throw new Error(t("图片仍在 ComfyUI 运行，请稍后刷新。","The image is still running in ComfyUI; refresh later.","画像はComfyUIで処理中です。後で更新してください。","圖片仍在 ComfyUI 執行，請稍後重新整理。"));
  };
  const ensureSegmentCharacterImages=async(current:Production,segmentId:string):Promise<Production>=>{
    const target=current.segments.find(item=>item.id===segmentId);
    if(!target)return current;
    const selectedNames=new Set(target.card_selection.characters
      .map(name=>name.trim().toLocaleLowerCase()).filter(Boolean));
    const missing=current.cards.characters.filter(card=>
      !card.asset_ids.length&&selectedNames.has(card.name.trim().toLocaleLowerCase()));
    if(!missing.length)return current;
    const activeImageModel=await resolveImageModel();
    for(let i=0;i<missing.length;i++){
      const card=current.cards.characters.find(item=>item.id===missing[i].id)||missing[i];
      setBusy(t(
        "第 "+target.index+" 段 · 补角色身份图 "+(i+1)+"/"+missing.length,
        "Clip "+target.index+" · character identity "+(i+1)+"/"+missing.length,
        "クリップ "+target.index+"・キャラクター画像 "+(i+1)+"/"+missing.length,
        "第 "+target.index+" 段 · 補角色身份圖 "+(i+1)+"/"+missing.length));
      current=await produceCardImage(current,"characters",card,activeImageModel);
    }
    return current;
  };
  const generateCardImage=(kind:CardKind,card:ProductionCard)=>run(t("生成参考图","Generate reference image","参照画像を生成","生成參考圖"),async()=>{
    const current=await save();await produceCardImage(current,kind,card);
    setNotice(t("新图已绑定；旧图仍保留，可逐张移除。","New image attached; previous images remain available for removal.","新しい画像を追加しました。以前の画像は個別に外せます。","新圖已綁定；舊圖仍保留，可逐張移除。"));
  });
  const generateMissingCardImages=()=>run(t("批量生成缺少的资产图","Generate missing card images","不足カード画像を一括生成","批量生成缺少的資產圖"),async()=>{
    let current=await save();const kinds:CardKind[]=["characters","wardrobe","props","environments"];
    const missing=kinds.flatMap(kind=>current.cards[kind].filter(card=>!card.asset_ids.length).map(card=>({kind,card})));
    if(!missing.length){setNotice(t("所有视觉卡已有参考图。","All visual cards already have images.","すべての視覚カードに画像があります。","所有視覺卡已有參考圖。"));return;}
    for(let index=0;index<Math.min(missing.length,24);index++){
      const {kind,card}=missing[index];setBusy(t("资产生图 "+(index+1)+"/"+Math.min(missing.length,24),"Card images "+(index+1)+"/"+Math.min(missing.length,24),"カード画像 "+(index+1)+"/"+Math.min(missing.length,24),"資產生圖 "+(index+1)+"/"+Math.min(missing.length,24)));
      current=await produceCardImage(current,kind,card);
    }
    setNotice(missing.length>24?t("本次完成前 24 张；其余可再次点击批量补图。","The first 24 images are complete. Run the batch again for the remainder.","先頭24枚を生成しました。残りは再度一括生成してください。","本次完成前 24 張；其餘可再次點擊批量補圖。"):t("缺图卡片已逐张生成；可检查、删除或重做。","Missing card images were generated sequentially; review, remove or regenerate each one.","不足画像を順に生成しました。確認・削除・再生成できます。","缺圖卡片已逐張生成；可檢查、刪除或重做。"));
  });
  const planCardsAndImages=()=>run(t("从剧情规划卡片并生图","Plan cards and images from story","物語からカードと画像を生成","從劇情規劃卡片並生圖"),async()=>{
    if(!models.includes(imageModel))throw new Error(t("请先到设置选择可用的本地生图配方。","Choose an available local image recipe in Settings first.","先に設定で利用可能な画像レシピを選択してください。","請先到設定選擇可用的本地生圖配方。"));
    let current=await save();current=await api("/productions/"+current.id+"/cards/plan",{force:true},undefined,"POST",{timeoutMs:900000}) as Production;
    setProduction(current);setDraft(current);
    if(current.card_planner_warning)throw new Error(current.card_planner_warning);
    const kinds:CardKind[]=["characters","wardrobe","props","environments"];
    const missing=kinds.flatMap(kind=>current.cards[kind].filter(card=>!card.asset_ids.length).map(card=>({kind,card})));
    for(let index=0;index<Math.min(missing.length,24);index++){
      setBusy(t("剧情资产生图 "+(index+1)+"/"+Math.min(missing.length,24),"Story assets "+(index+1)+"/"+Math.min(missing.length,24),"物語素材 "+(index+1)+"/"+Math.min(missing.length,24),"劇情資產生圖 "+(index+1)+"/"+Math.min(missing.length,24)));
      current=await produceCardImage(current,missing[index].kind,missing[index].card);
    }
    setNotice(missing.length>24?t("已按剧情建卡并生成前 24 张缺图；可再次点击批量补图。","Story cards and the first 24 missing images are ready; run missing-image batch for the rest.","物語カードと先頭24枚の画像を作成しました。残りは再度一括生成してください。","已按劇情建卡並生成前 24 張缺圖；可再次點擊批量補圖。"):t("已按剧情建卡并补图。请逐张审核，不满意可删除或再生成。","Story cards and missing images are ready. Review each; remove or regenerate as needed.","物語カードと画像を生成しました。確認し、必要なら削除・再生成してください。","已按劇情建卡並補圖。請逐張審核，不滿意可刪除或再生成。"));
  });
  const saveCollection=()=>run(t("保存命名卡组","Save named card set","名前付きカードセットを保存","儲存命名卡組"),async()=>{
    const saved=await save();
    const result=await api("/productions/"+saved.id+"/card-collection",{name:saved.card_collection_name}) as any;
    setProduction({...saved,card_collection_id:result.id,card_collection_name:result.name});setSelectedCollection(result.id);await refreshCollections();
    setNotice(t("已增量同步到独立卡组；其他项目已有的卡和图片不会被本项目的空白卡覆盖。以后其他剧本可合并载入。","Synced to the independent set without deleting cards or images supplied by other projects. Other scripts can merge it in.","独立カードセットへ追加同期しました。別作品のカードや画像は削除されず、他の脚本にも統合できます。","已增量同步到獨立卡組；其他專案已有的卡和圖片不會被本專案的空白卡覆蓋。"));
  });
  const saveCurrentEpisodeCollection=()=>{
    if(!production)return;
    const episode=production.episodes.find(item=>item.index===production.current_episode);
    const suffix=episode?.title?.trim()||t("当前集","Current episode","現在の話","目前集");
    const defaultName=(production.card_collection_name||production.title)+" · "+suffix;
    const name=window.prompt(t("将当前集实际使用的卡另存为新卡组。请输入名称：","Save only cards used by the current episode as a new set. Enter its name:","現在の話で実際に使うカードだけを新しいセットとして保存します。名前を入力してください：","將目前集實際使用的卡另存為新卡組。請輸入名稱："),defaultName)?.trim();
    if(!name)return;
    void run(t("另存当前集卡组","Save current-episode set","現在話カードを別名保存","另存目前集卡組"),async()=>{
      const saved=await save();
      const result=await api("/productions/"+saved.id+"/card-collection/current-episode",{name}) as any;
      setSelectedCollection(result.id);await refreshCollections();
      setNotice(t("已另存当前集卡组“"+result.name+"”，共 "+result.card_count+" 张。只包含当前集分镜实际引用的卡、本集角色及关联声线；原共享卡组和项目关联均未改变。","Saved current-episode set “"+result.name+"” with "+result.card_count+" cards. It contains only cards used by this episode, its cast and linked voices; the original shared set and project link were not changed.","現在話カードセット「"+result.name+"」を "+result.card_count+" 枚で保存しました。この話で使用するカード、登場人物、関連音声のみを含み、元の共有セットと作品の関連付けは変更していません。","已另存目前集卡組「"+result.name+"」，共 "+result.card_count+" 張。只包含目前集分鏡實際引用的卡、本集角色及關聯聲線；原共享卡組和專案關聯均未改變。"));
    });
  };
  const applyCollection=(replace=false)=>{
    if(!production||!selectedCollection)return;
    if(replace&&!window.confirm(t(
      "用所选卡组替换本项目当前全部资产卡吗？共享卡组、素材文件、已有分镜和视频不会删除；已有提示词会标记为需要更新。",
      "Replace all cards in this production with the selected set? Shared sets, media, storyboards and existing videos are kept; prepared prompts will be marked for update.",
      "選択したセットでこの作品の素材カードをすべて置き換えますか？共有セット、素材、絵コンテ、既存映像は保持され、準備済みプロンプトは更新対象になります。",
      "要用所選卡組取代本專案目前全部資產卡嗎？共享卡組、素材檔案、已有分鏡和影片不會刪除；已有提示詞會標記為需要更新。")))return;
    void run(replace?t("替换项目卡组","Replace project cards","作品カードを置換","取代專案卡組"):t("载入卡组","Load card set","カードセットを読込","載入卡組"),async()=>{
      const next=await api("/productions/"+production.id+"/card-collection/"+selectedCollection+"/apply",{replace}) as Production;
      setProduction(next);setDraft(next);setSelectedCollection("");
      setNotice(replace?t("已用所选卡组替换本项目资产卡；共享卡组、素材和已有视频均保留。","Project cards were replaced with the selected set; shared sets, media and existing videos were preserved.","選択したセットで作品カードを置換しました。共有セット、素材、既存映像は保持されています。","已用所選卡組取代本專案資產卡；共享卡組、素材和已有影片均保留。"):t("已按名称合并卡片；本项目原有卡片保留。","Cards were merged by name; this production's existing cards were kept.","名前でカードを統合し、現在のカードは保持しました。","已按名稱合併卡片；本專案原有卡片保留。"));
    });
  };
  const clearProjectCards=()=>{
    if(!production)return;
    if(!window.confirm(t(
      "清空本项目的全部资产卡和总图吗？共享卡组、素材文件、分镜和已有视频不会删除。",
      "Clear all cards and overviews from this production? Shared sets, media, storyboards and existing videos will not be deleted.",
      "この作品の素材カードと総覧画像をすべて空にしますか？共有セット、素材、絵コンテ、既存映像は削除されません。",
      "要清空本專案的全部資產卡和總圖嗎？共享卡組、素材檔案、分鏡和已有影片不會刪除。")))return;
    void run(t("清空项目资产卡","Clear project cards","作品カードを空にする","清空專案資產卡"),async()=>{
      const next=await api("/productions/"+production.id+"/cards/clear",{}) as Production;
      setProduction(next);setDraft(next);setSelectedCollection("");
      setNotice(t("本项目资产卡已清空；现在可以选择正确卡组并载入。共享卡组和素材文件均保留。","This production's cards are clear. You can now choose and load the correct set. Shared sets and media were preserved.","作品カードを空にしました。正しいセットを選んで読み込めます。共有セットと素材は保持されています。","本專案資產卡已清空；現在可以選擇正確卡組並載入。共享卡組和素材檔案均保留。"));
    });
  };
  const toggleCardSetDetails=(item:CardCollection)=>{
    if(openCardSetId===item.id){setOpenCardSetId(null);return;}
    if(cardSetDetails[item.id]){setOpenCardSetId(item.id);return;}
    void run(t("读取卡组","Open card set","カードセットを開く","讀取卡組"),async()=>{
      const detail=await api("/card-collections/"+item.id) as CardCollectionDetail;
      setCardSetDetails(current=>({...current,[item.id]:detail}));setOpenCardSetId(item.id);
    });
  };
  const applyManagedCardSet=(item:CardCollection,replace=false)=>{
    if(!production){setNotice(t("请先在“剧集 / 片段”打开或创建一个片段，再套用资料库。","Open or create an episode/clip part before applying the library.","先に「エピソード／クリップ」でパートを開くか作成してから資料庫を適用してください。","請先在「劇集／片段」開啟或建立一個片段，再套用資料庫。"));return;}
    if(replace&&!window.confirm(t("用“"+item.name+"”替换当前项目的全部资产卡吗？共享资料、素材、分镜和已有视频均保留。","Replace all current project cards with “"+item.name+"”? Shared records, media, storyboards and existing videos are preserved.","「"+item.name+"」で現在の作品カードをすべて置き換えますか？共有資料、素材、絵コンテ、既存映像は保持されます。","要用「"+item.name+"」取代目前專案的全部資產卡嗎？共享資料、素材、分鏡和已有影片均保留。")))return;
    void run(replace?t("替换套用卡组","Replace with card set","カードセットで置換","取代套用卡組"):t("套用卡组","Apply card set","カードセットを適用","套用卡組"),async()=>{
      const saved=await save();
      const next=await api("/productions/"+saved.id+"/card-collection/"+item.id+"/apply",{replace}) as Production;
      setProduction(next);setDraft(next);setSelectedCollection("");await refreshList();
      setNotice(replace?t("已替换当前项目资产卡；旧项目卡不再叠加，共享资料和素材仍保留。","Current project cards were replaced instead of stacked; shared records and media remain available.","現在の作品カードを重ねずに置換しました。共有資料と素材は保持されています。","已取代目前專案資產卡；舊專案卡不再疊加，共享資料和素材仍保留。"):t("卡组已合并到当前项目。同名项目卡优先，角色关联已自动重绑，声线语言已跟随项目语言。","The set was merged into the current project. Existing same-name cards take priority, links were rebound, and voice language now follows the project.","カードセットを現在の作品に統合しました。同名カードを優先し、関連付けを再接続して、音声言語を作品言語に合わせました。","卡組已合併到目前專案。同名專案卡優先，角色關聯已自動重綁，聲線語言已跟隨專案語言。"));
    });
  };
  const renameManagedCardSet=(item:CardCollection)=>{
    const name=window.prompt(t("输入新的卡组名称","Enter a new card-set name","新しいカードセット名を入力","輸入新的卡組名稱"),item.name)?.trim();
    if(!name||name===item.name)return;
    void run(t("重命名卡组","Rename card set","カードセット名を変更","重新命名卡組"),async()=>{
      const detail=await apiPatch("/card-collections/"+item.id,{name}) as CardCollectionDetail;
      setCardSetDetails(current=>({...current,[item.id]:detail}));
      if(production?.card_collection_id===item.id)setProduction({...production,card_collection_name:detail.name});
      await refreshCollections();
      setNotice(t("卡组已重命名；已关联项目中的卡片内容没有变化。","The card set was renamed; card contents in linked projects were unchanged.","カードセット名を変更しました。関連作品内のカード内容は変わりません。","卡組已重新命名；已關聯專案中的卡片內容沒有變化。"));
    });
  };
  const duplicateManagedCardSet=(item:CardCollection)=>{
    const defaultName=item.name+" "+t("副本","copy","コピー","副本");
    const name=window.prompt(t("复制为新卡组","Name the duplicated card set","複製するカードセット名","複製為新卡組"),defaultName)?.trim();
    if(!name)return;
    void run(t("复制卡组","Duplicate card set","カードセットを複製","複製卡組"),async()=>{
      const detail=await api("/card-collections/"+item.id+"/duplicate",{name}) as CardCollectionDetail;
      setCardSetDetails(current=>({...current,[detail.id]:detail}));await refreshCollections();setOpenCardSetId(detail.id);
      setNotice(t("已创建独立副本；修改副本不会改变原卡组。","An independent copy was created; editing it will not change the original set.","独立したコピーを作成しました。コピーを変更しても元のセットは変わりません。","已建立獨立副本；修改副本不會改變原卡組。"));
    });
  };
  const exportManagedCardSet=(item:CardCollection)=>void run(t("导出卡组","Export card set","カードセットを書き出す","匯出卡組"),async()=>{
    const detail=cardSetDetails[item.id]||await api("/card-collections/"+item.id) as CardCollectionDetail;
    setCardSetDetails(current=>({...current,[item.id]:detail}));
    downloadText(safeDownloadName(item.name)+"-card-set.json",JSON.stringify(detail,null,2),"application/json");
    setNotice(t("卡组 JSON 已导出。素材文件仍保存在本机卡库中。","The card-set JSON was exported. Media files remain in the local asset library.","カードセットJSONを書き出しました。素材ファイルはローカル素材庫に残ります。","卡組 JSON 已匯出。素材檔案仍保存在本機卡庫中。"));
  });
  const deleteManagedCardSet=(item:CardCollection)=>{
    if(!window.confirm(t("确定归档卡组“"+item.name+"”吗？项目中已有的卡片、图片和音频都不会删除。","Archive card set “"+item.name+"”? Cards, images and audio already copied into projects will not be deleted.","カードセット「"+item.name+"」をアーカイブしますか？作品内のカード・画像・音声は削除されません。","確定封存卡組「"+item.name+"」嗎？專案中已有的卡片、圖片和音訊都不會刪除。")))return;
    void run(t("归档卡组","Archive card set","カードセットをアーカイブ","封存卡組"),async()=>{
      await api("/card-collections/"+item.id,undefined,undefined,"DELETE");
      setCardSetDetails(current=>{const next={...current};delete next[item.id];return next;});
      if(openCardSetId===item.id)setOpenCardSetId(null);if(selectedCollection===item.id)setSelectedCollection("");
      if(production?.card_collection_id===item.id)setProduction({...production,card_collection_id:null});
      await refreshCollections();
      setNotice(t("卡组已安全归档。项目卡片和全部素材均已保留。","The card set was safely archived. Project cards and all media were preserved.","カードセットを安全にアーカイブしました。作品カードと素材はすべて保持されています。","卡組已安全封存。專案卡片和全部素材均已保留。"));
    });
  };

  const toggleSegmentSelection=(segmentId:string)=>setSelectedSegmentIds(current=>
    current.includes(segmentId)?current.filter(id=>id!==segmentId):[...current,segmentId]);
  const selectUpdateCandidates=()=>setSelectedSegmentIds(current=>{
    const allSelected=updateCandidateIds.length>0&&updateCandidateIds.every(id=>current.includes(id));
    return allSelected?current.filter(id=>!updateCandidateIds.includes(id)):
      Array.from(new Set([...current,...updateCandidateIds]));
  });
  const selectAllOutputSegments=()=>setSelectedSegmentIds(current=>{
    const allSelected=outputSegmentIds.length>0&&outputSegmentIds.every(id=>current.includes(id));
    return allSelected?current.filter(id=>!outputSegmentIds.includes(id)):
      Array.from(new Set([...current,...outputSegmentIds]));
  });
  const toggleOutputSegmentSelection=(segmentId:string)=>setSelectedSegmentIds(current=>
    current.includes(segmentId)?current.filter(id=>id!==segmentId):[...current,segmentId]);
  const prepareOne=(segment:Segment,open=false)=>run(t("准备 H3 分镜工程","Prepare H3 clip project","H3クリッププロジェクトを準備","準備 H3 分鏡專案"),async()=>{
    if(open&&production?.task_state==="paused"&&segment.project_id){await onOpenProject(segment.project_id);onStudio();return;}
    const saved=await save();
    const result=await api("/productions/"+saved.id+"/segments/"+segment.id+"/materialize",{},undefined,undefined,{timeoutMs:60000});
    setProduction(result.production);await refreshList();
    if(open){await onOpenProject(result.project.id);onStudio();}
    else setNotice(t("第 "+segment.index+" 段已成为独立 H3 工程。","Clip "+segment.index+" is now an independent H3 project.","クリップ "+segment.index+" を独立したH3プロジェクトにしました。","第 "+segment.index+" 段已成為獨立 H3 專案。"));
  });
  const prepareMissing=()=>run(t("只补齐缺失或已过期的 H3 工程","Prepare missing or stale H3 projects only","不足または期限切れのH3プロジェクトのみ準備","只補齊缺失或已過期的 H3 專案"),async()=>{
    const saved=await save();
    const result=await api("/productions/"+saved.id+"/materialize",{only_missing:true},undefined,undefined,{timeoutMs:180000});
    setProduction(result.production);await refreshList();
    setNotice(t("已准备 "+result.prepared.length+" 段，保留 "+result.skipped.length+" 段现有成果。","Prepared "+result.prepared.length+" clips and retained "+result.skipped.length+" existing results.",result.prepared.length+" 件を準備し、既存の "+result.skipped.length+" 件を保持しました。","已準備 "+result.prepared.length+" 段，保留 "+result.skipped.length+" 段現有成果。"));
  });
  const refreshOutputs=async(id=production?.id,silent=false)=>{
    if(!id){setOutputs(null);return null;}
    if(!silent)setOutputsLoading(true);
    try{const value=await api("/productions/"+id+"/outputs") as ProductionOutputs;setOutputs(value);return value;}
    catch(e){if(!silent)setError((e as Error).message);return null;}
    finally{if(!silent)setOutputsLoading(false);}
  };
  const selectVideo=async(row:ProductionOutputRow,runId:string)=>run(t("选择采用版本","Select adopted take","採用テイクを選択","選擇採用版本"),async()=>{
    if(!production)return;
    const value=await apiPatch("/productions/"+production.id+"/segments/"+row.segment_id+"/video",{run_id:runId||null}) as ProductionOutputs;
    autoMergeAttempt.current="";setOutputs(value);
  });
  const reviewTake=async(row:ProductionOutputRow,take:ProductionVideoJob)=>run(t("质检视频版本","Review video take","映像テイクを検査","質檢影片版本"),async()=>{
    if(!production)return;
    const result=await api("/productions/"+production.id+"/segments/"+row.segment_id+"/runs/"+take.id+"/quality",{force:true},undefined,"POST",{timeoutMs:300000}) as {outputs:ProductionOutputs};
    setOutputs(result.outputs);autoMergeAttempt.current="";
    const review=result.outputs.segments.find(item=>item.segment_id===row.segment_id)?.candidates.find(item=>item.id===take.id)?.quality_review;
    setNotice(review?.status==="failed"?t("质检发现明确问题：该版本不会被采用。请先查看证据，再决定是否批准修复重做。","Quality review found a clear defect. This take will not be adopted. Review the evidence before approving a repair rerender.","品質検査で明確な問題が見つかりました。このテイクは採用されません。証拠を確認してから修正再生成を承認してください。","質檢發現明確問題：此版本不會被採用。請先查看證據，再決定是否批准修復重做。"):t("本段视频质检已完成。","This take's quality review is complete.","このテイクの品質検査が完了しました。","本段影片質檢已完成。"));
  });
  const reviewLegacyVideos=async()=>run(t("批量质检旧版视频","Review legacy videos","旧版映像を一括検査","批量質檢舊版影片"),async()=>{
    if(!production||!legacyUnreviewedCount||legacyReviewRunning)return;
    if(!window.confirm(t("将只检查当前采用的 "+legacyUnreviewedCount+" 个旧版视频，不会修改分镜、提示词或重新生成视频。继续吗？","Review the "+legacyUnreviewedCount+" currently adopted legacy takes only? Storyboards and prompts will not be changed, and no video will be rerendered.","現在採用中の旧版映像 "+legacyUnreviewedCount+" 件だけを検査します。絵コンテやプロンプトは変更せず、映像も再生成しません。続けますか？","只會檢查目前採用的 "+legacyUnreviewedCount+" 個舊版影片，不會修改分鏡、提示詞或重新生成影片。繼續嗎？")))return;
    const result=await api("/productions/"+production.id+"/quality",{legacy_only:true},undefined,"POST",{timeoutMs:30000}) as {quality_batch:ProductionQualityBatch;outputs:ProductionOutputs};
    setOutputs(result.outputs);autoMergeAttempt.current="";
    setNotice(t("旧版视频质检已在后台启动。可离开当前页面；不会修改分镜、提示词或重做视频，完成后结果会自动刷新。","Legacy video review started in the background. You may leave this page. It will not change storyboards or prompts or rerender videos, and results refresh automatically.","旧版映像の検査をバックグラウンドで開始しました。このページを離れても構いません。絵コンテやプロンプトは変更せず、映像も再生成しません。結果は自動更新されます。","舊版影片質檢已在背景啟動。可離開目前頁面；不會修改分鏡、提示詞或重做影片，完成後結果會自動重新整理。"));
  });
  const rereviewSelectedQuality=async()=>run(t("批量质检选中版本","Review selected takes","選択テイクを一括検査","批量質檢選中版本"),async()=>{
    if(!production||!selectedQualityRunIds.length)return;
    const count=selectedQualityRunIds.length;
    const result=await api("/productions/"+production.id+"/quality",{legacy_only:false,run_ids:selectedQualityRunIds},undefined,"POST",{timeoutMs:30000}) as {quality_batch:ProductionQualityBatch;outputs:ProductionOutputs};
    setOutputs(result.outputs);setSelectedSegmentIds([]);setSelectedQualityRunIds([]);autoMergeAttempt.current="";
    setNotice(t("已在后台质检选中的 "+count+" 个版本；不会修改提示词或重做视频，结果会自动刷新。","Reviewing "+count+" selected takes in the background. Prompts and videos are unchanged; results refresh automatically.","選択した "+count+" 件をバックグラウンドで検査します。プロンプトや映像は変更せず、結果は自動更新されます。","已在背景質檢選中的 "+count+" 個版本；不會修改提示詞或重做影片，結果會自動重新整理。"));
  });
  const openQualityAttention=()=>{
    const runIds=qualityOverrideTargets.map(item=>item.run_id);
    if(!runIds.length)return;
    setSelectedSegmentIds(qualityOverrideTargets.map(item=>item.segment_id));
    setSelectedQualityRunIds(runIds);
    setProductionPage("output");
    setNotice(t(
      "已定位并选中全部 "+runIds.length+" 个待处理质检版本。请先查看视频与证据，再选择批量重新质检或批量判定合格。",
      "Located and selected all "+runIds.length+" QC takes needing a decision. Review the videos and evidence, then re-review or accept the selection in a batch.",
      "判断待ちの品質検査テイク "+runIds.length+" 件をすべて選択しました。映像と証拠を確認し、一括再検査または一括承認を選んでください。",
      "已定位並選中全部 "+runIds.length+" 個待處理質檢版本。請先查看影片與證據，再選擇批量重新質檢或批量判定合格。",
    ));
    window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>{
      document.querySelector<HTMLElement>(".production-quality-batch")?.scrollIntoView({behavior:"smooth",block:"center"});
    }));
  };
  const openAutomationBlockers=()=>{
    if(!automationBlockedRows.length)return;
    const segmentIds=automationBlockedRows.map(row=>row.segment_id);
    setSelectedSegmentIds(segmentIds);
    setOpenSegmentId(segmentIds[0]||null);
    setProductionPage("storyboard");
    setNotice(t(
      "已定位并选中全部 "+segmentIds.length+" 个未完成分镜。展开后可查看技术原因和原始内容；处理完成后再次点击一键流程，只会重试未完成部分。",
      "Located and selected all "+segmentIds.length+" unfinished clips. Open them to inspect the technical reason and source content; then run the pipeline again to retry only unfinished work.",
      "未完了の "+segmentIds.length+" 件を選択しました。技術的な理由と元内容を確認後、全工程を再開すると未完了分だけ再試行します。",
      "已定位並選中全部 "+segmentIds.length+" 個未完成分鏡。展開後可查看技術原因和原始內容；處理完成後再次點擊一鍵流程，只會重試未完成部分。"
    ));
    window.requestAnimationFrame(()=>window.requestAnimationFrame(()=>{
      document.querySelector<HTMLElement>(".segment-selection-toolbar")?.scrollIntoView({behavior:"smooth",block:"center"});
    }));
  };
  const approveQualityRepair=async(row:ProductionOutputRow,take:ProductionVideoJob)=>run(t("批准修复并重做","Approve repair and rerender","修正と再生成を承認","批准修復並重做"),async()=>{
    if(!production)return;
    if(!window.confirm(t("将把质检要求加入本段提示词，并在后台生成一个新版本。失败版本会保留但不会采用。继续吗？","Add the review repair requirements to this clip and render a new take in the background? The rejected take is kept but not adopted.","品質検査の修正条件をこのクリップに追加し、バックグラウンドで新しいテイクを生成します。不合格テイクは保持されますが採用されません。続けますか？","會把質檢要求加入本段提示詞，並在背景生成新版本。失敗版本會保留但不採用。繼續嗎？")))return;
    const result=await api("/productions/"+production.id+"/segments/"+row.segment_id+"/runs/"+take.id+"/quality/approve-repair",{},undefined,"POST",{timeoutMs:30000}) as {production:Production;outputs:ProductionOutputs};
    setProduction(result.production);setDraft(result.production);setOutputs(result.outputs);autoMergeAttempt.current="";
    setNotice(t("已人工批准修复；后台将只重建本段并生成新版本。","Repair approved. The background queue will rebuild only this clip and create a new take.","修正を承認しました。バックグラウンドでこのクリップだけを再構築し、新しいテイクを生成します。","已人工批准修復；背景會只重建本段並生成新版本。"));
  });
  const acceptQualityOverride=async(row:ProductionOutputRow,take:ProductionVideoJob)=>run(t("人工判定合格","Accept after human review","手動で合格にする","人工判定合格"),async()=>{
    if(!production)return;
    if(!window.confirm(t("你已查看该版本和质检证据，并确认它可以进入最终合片吗？原质检问题会保留在记录中。","Have you reviewed this take and its QC evidence and confirmed that it may enter the final assembly? The original QC findings remain in the record.","このテイクと品質検査の証拠を確認し、最終結合への使用を承認しますか？元の検査結果は記録に残ります。","你已查看此版本和質檢證據，並確認它可以進入最終合片嗎？原質檢問題會保留在記錄中。")))return;
    const result=await api("/productions/"+production.id+"/segments/"+row.segment_id+"/runs/"+take.id+"/quality/accept",{},undefined,"POST",{timeoutMs:30000}) as {outputs:ProductionOutputs};
    setOutputs(result.outputs);autoMergeAttempt.current="";
    setNotice(t("已记录人工判定合格；此版本现可作为采用版本进入合片。","Human acceptance recorded. This take may now be adopted and assembled.","手動承認を記録しました。このテイクを採用して結合できます。","已記錄人工判定合格；此版本現在可作為採用版本進入合片。"));
  });
  const acceptSelectedQualityOverrides=async()=>run(t("批量判定合格","Accept selected takes","選択テイクを一括承認","批量判定合格"),async()=>{
    if(!production||!selectedQualityRunIds.length)return;
    const selected=new Set(selectedQualityRunIds);
    const items=qualityOverrideTargets.filter(item=>selected.has(item.run_id));
    if(!items.length)return;
    if(!window.confirm(t(
      "你已逐一查看所选 "+items.length+" 个视频及其质检证据，并确认全部可以进入最终合片吗？这是人工放行，不会删除原质检问题，也不会自动重做视频。",
      "Have you reviewed the "+items.length+" selected takes and their QC evidence and confirmed that every one may enter the final assembly? This is a human release: original findings remain and no video is rerendered.",
      "選択した "+items.length+" 件のテイクと品質検査証拠を個別に確認し、すべて最終結合に使用できると判断しましたか？手動承認のため、元の検査結果は保持され、映像は再生成されません。",
      "你已逐一查看所選 "+items.length+" 個影片及其質檢證據，並確認全部可進入最終合片嗎？這是人工放行，不會刪除原質檢問題，也不會自動重做影片。"
    )))return;
    const result=await api("/productions/"+production.id+"/quality/accept",{
      items:items.map(item=>({segment_id:item.segment_id,run_id:item.run_id})),
    },undefined,"POST",{timeoutMs:30000}) as {accepted_count:number;outputs:ProductionOutputs};
    setOutputs(result.outputs);setSelectedSegmentIds([]);setSelectedQualityRunIds([]);autoMergeAttempt.current="";
    setNotice(t(
      "已批量人工放行 "+result.accepted_count+" 个版本；原质检问题仍保留，采用版本现可进入合片。",
      result.accepted_count+" takes were manually released. Original QC findings remain, and the adopted takes may now enter assembly.",
      result.accepted_count+" 件を手動で一括承認しました。元の品質検査結果は保持され、採用テイクを結合に使用できます。",
      "已批量人工放行 "+result.accepted_count+" 個版本；原質檢問題仍保留，採用版本現在可進入合片。"
    ));
  });
  const boundaryAction=async(row:ProductionOutputRow,action:"save"|"use_next"|"hard_cut")=>run(
    action==="save"?t("保存连续性帧","Save continuity frame","連続性フレームを保存","儲存連續性影格"):
    action==="use_next"?t("用于下一镜头","Use for next shot","次ショットに使用","用於下一鏡頭"):
    t("改为普通硬切","Use a normal hard cut","通常のハードカットに変更","改為普通硬切"),async()=>{
      if(!production)return;
      const result=await api("/productions/"+production.id+"/boundaries/"+row.segment_id,{action}) as {production:Production;outputs:ProductionOutputs;asset_id?:string|null};
      setProduction(result.production);setDraft(result.production);setOutputs(result.outputs);autoMergeAttempt.current="";
      setNotice(action==="save"?t("已把上一段实际最后一帧保存为连续性帧。","The preceding take's actual final frame was saved for continuity.","前のテイクの実際の最終フレームを連続性用に保存しました。","已把上一段實際最後一影格儲存為連續性影格。"):
        action==="use_next"?t("已指定下一镜头使用上一段采用版本的 MMH3 结尾状态；请重做下一段提示词与视频。","The next shot now uses the adopted preceding take's MMH3 ending state. Regenerate its prompt and video.","次ショットは前の採用テイクのMMH3終了状態を使用します。次のプロンプトと映像を再生成してください。","已指定下一鏡頭使用上一段採用版本的 MMH3 結尾狀態；請重做下一段提示詞與影片。"):
        t("下一段已改为普通硬切，不再错误续接上一段末帧。","The next clip now uses a normal hard cut and will not inherit the previous ending.","次クリップを通常のハードカットに変更し、前の終端を継承しません。","下一段已改為普通硬切，不再錯誤續接上一段末幀。"));
    });
  const queuePausedNotice=()=>t(
    "本集已暂停，后续片段不再提交；若当前正在渲染，系统会立即停止属于本集的 ComfyUI 请求。下次恢复后会从缺失处重新生成。",
    "This episode is paused and no later clips will be submitted. If a clip is rendering, Studio immediately stops the owned ComfyUI request. Resume later to regenerate only missing work.",
    "この話を一時停止し、後続クリップは送信しません。レンダー中の場合、この話が所有する ComfyUI リクエストを直ちに停止します。再開時は不足分だけを再生成します。",
    "本集已暫停，後續片段不再提交；若目前正在渲染，系統會立即停止屬於本集的 ComfyUI 請求。下次恢復後會從缺失處重新生成。"
  );
  const stopIfPauseRequested=()=>{if(pauseRequestedRef.current)throw new Error(QUEUE_PAUSE_SIGNAL);};
  const isPauseRequestError=(error:unknown)=>pauseRequestedRef.current||(error as Error).message===QUEUE_PAUSE_SIGNAL;
  const setTaskState=async(state:"active"|"paused")=>{
    if(!production||taskStateBusy)return;
    if(state==="paused")pauseRequestedRef.current=true;
    setTaskStateBusy(true);setError("");
    try{
      const value=await apiPatch("/productions/"+production.id,{task_state:state}) as Production;
      pauseRequestedRef.current=state==="paused";
      setProduction(value);setDraft(value);
      const wasPaused=value.automation?.status==="paused";
      const timingNeedsUpdate=authoredTimingNeedsReplan(value);
      const storyboardNeedsUpdate=state==="active"&&(wasPaused||timingNeedsUpdate)&&!fullRunPreparationComplete("storyboard",value);
      if(state==="active"&&wasPaused&&!storyboardNeedsUpdate){
        const resumed=await api("/productions/"+production.id+"/automation/start",{merge:true,review:false},undefined,"POST",{timeoutMs:30000}) as {production:Production;outputs:ProductionOutputs};
        setProduction(resumed.production);setDraft(resumed.production);setOutputs(resumed.outputs);
      }else if(state==="paused"){
        await refreshOutputs(production.id,true);
      }
      await refreshList();
      setNotice(state==="paused"?queuePausedNotice():timingNeedsUpdate?t(
        "已解除暂停。点击“按原时码更新分镜并继续”，重新对齐镜头和旁白。",
        "The episode is unpaused. Select Replan with source timing & continue to realign the shots and narration.",
        "一時停止を解除しました。「原稿の時刻で再計画して続行」でショットとナレーションの時刻を合わせ直します。",
        "已解除暫停。點擊「依原時碼更新分鏡並繼續」，重新對齊鏡頭和旁白。"
      ):storyboardNeedsUpdate?t(
        "本集已解除暂停，分镜需要更新。请点“重新一键生成”更新分镜、提示词和视频。",
        "The episode is unpaused and the storyboard needs updating. Choose Regenerate all to update the storyboard, prompts and videos.",
        "一時停止を解除しました。絵コンテの更新が必要です。「全編を再生成」で絵コンテ、プロンプト、映像を更新してください。",
        "本集已解除暫停，分鏡需要更新。請點「重新一鍵生成」更新分鏡、提示詞和影片。"
      ):t(
        wasPaused
          ?"制作任务已恢复，后台会从缺失片段自动继续；已完成内容不会重做。"
          :"制作任务已恢复。已完成内容仍然保留；点“继续完成本集”即可只处理缺失部分。",
        wasPaused
          ?"Production resumed. The background queue continues automatically from missing clips; completed work is not regenerated."
          :"Production resumed. Completed work is still preserved; choose Resume episode to process only missing work.",
        wasPaused
          ?"制作を再開しました。バックグラウンドキューは不足クリップから自動的に続行し、完成済み内容は再生成しません。"
          :"制作タスクを再開しました。完成済み内容は保持されています。「この話を続行」で不足分だけを処理できます。",
        wasPaused
          ?"製作任務已恢復，背景會從缺失片段自動繼續；已完成內容不會重做。"
          :"製作任務已恢復。已完成內容仍然保留；點「繼續完成本集」即可只處理缺失部分。"));
    }catch(e){
      if(state==="paused")pauseRequestedRef.current=false;
      setError((e as Error).message);
    }finally{setTaskStateBusy(false);}
  };
  const exportStory=()=>{if(!production)return;downloadText(safeDownloadName(production.title)+"-story.md",productionStoryExport(production),"text/markdown;charset=utf-8");};
  const exportDialogue=()=>{if(!production)return;downloadText(safeDownloadName(production.title)+"-dialogue.txt",productionDialogueExport(production),"text/plain;charset=utf-8");};
  const deleteProduction=()=>run(t("删除片段","Delete part","パートを削除","刪除片段"),async()=>{
    if(!production)return;
    if(!window.confirm(t("确定从“剧集 / 片段”列表删除“"+production.title+"”吗？当前卡库会自动保存为独立命名卡组；H3 分镜工程和视频也会保留。","Remove “"+production.title+"” from the Episodes / Clips list? Its current cards will be saved automatically as an independent named card set; H3 clip projects and videos are also kept.","「"+production.title+"」をエピソード／クリップ一覧から削除しますか？現在のカード庫は独立した名前付きカードセットとして自動保存され、H3クリップと映像も保持されます。","確定從「劇集／片段」列表刪除「"+production.title+"」嗎？目前卡庫會自動儲存為獨立命名卡組；H3 分鏡專案和影片也會保留。")))return;
    const deleted=await api("/productions/"+production.id,undefined,undefined,"DELETE") as {card_collection_name?:string|null};
    setEpisodeDurationEdit(null);setProduction(null);setOutputs(null);setDraft(blank(project));await refreshList();await refreshCollections();
    setNotice(t("片段已移除；卡库已保留为“"+(deleted.card_collection_name||production.card_collection_name)+"”，关联 H3 工程和视频结果也仍保留。","Part removed. Its cards remain as “"+(deleted.card_collection_name||production.card_collection_name)+"”; linked H3 projects and video results were also preserved.","パートを外しました。カードは「"+(deleted.card_collection_name||production.card_collection_name)+"」として残り、関連H3プロジェクトと映像も保持されています。","片段已移除；卡庫已保留為「"+(deleted.card_collection_name||production.card_collection_name)+"」，關聯 H3 專案和影片結果也仍保留。"));
  });
  const importVideoWorkflow=(file:File)=>run(t("导入 ComfyUI API 工作流","Import ComfyUI API workflow","ComfyUI APIワークフローを読込","匯入 ComfyUI API 工作流"),async()=>{
    if(file.size>2_000_000)throw new Error(t("工作流 JSON 不能超过 2 MB。","Workflow JSON must be 2 MB or smaller.","ワークフローJSONは2MB以下にしてください。","工作流 JSON 不能超過 2 MB。"));
    let graph:any;try{graph=JSON.parse(await file.text());}catch{throw new Error(t("请选择 ComfyUI 导出的 API 格式 JSON，不是界面截图或普通 workflow。","Choose a ComfyUI API-format JSON export, not an image or regular UI workflow.","画像や通常のUIワークフローではなく、ComfyUIのAPI形式JSONを選択してください。","請選擇 ComfyUI 匯出的 API 格式 JSON，不是介面截圖或普通 workflow。"));}
    const result=await api("/video-workflows",{name:file.name.replace(/\.json$/i,""),description:"Imported from "+file.name,graph}) as VideoWorkflow;
    await refreshVideoWorkflows();
    setNotice(t("已导入“"+result.name+"”。它不会替换内置流程；可在每个片段单独选择。","Imported “"+result.name+"”. It does not replace the built-in workflow and can be selected per clip.","「"+result.name+"」を読み込みました。内蔵ワークフローは置き換えず、クリップごとに選べます。","已匯入「"+result.name+"」。它不會取代內置流程；可在每個片段單獨選擇。"));
  });
  const deleteVideoWorkflow=(workflow:VideoWorkflow)=>run(t("删除视频工作流","Delete video workflow","映像ワークフローを削除","刪除影片工作流"),async()=>{
    if(workflow.builtin)return;
    if(!window.confirm(t("删除工作流“"+workflow.name+"”？已生成的视频不会删除。","Delete workflow “"+workflow.name+"”? Existing videos are kept.","ワークフロー「"+workflow.name+"」を削除しますか？生成済み映像は保持されます。","刪除工作流「"+workflow.name+"」？已生成的影片不會刪除。")))return;
    await api("/video-workflows/"+workflow.id,undefined,undefined,"DELETE");await refreshVideoWorkflows();
  });
  const buildFilm=async(automatic=false)=>{
    if(!production||merging)return;
    setMerging(true);setError("");
    try{
      const value=await api("/productions/"+production.id+"/film",{},undefined,"POST",{timeoutMs:1800000}) as ProductionOutputs;
      setOutputs(value);setNotice(automatic?(outputs?.manual_quality_pending_count?t("全部视频已自动合并为初版成片。先完整观看；只有不满意的镜头才需要按需启动 AI 质检，批准修复产生新版本后会再次自动合并。","All videos were assembled into the initial cut automatically. Watch it first; start AI QC only for unsatisfactory shots. Approved repairs trigger another automatic assembly.","全映像を初版として自動結合しました。まず通して確認し、不満なショットだけAI検査してください。承認した修正で新版ができると再度自動結合します。","全部影片已自動合併為初版成片。先完整觀看；只有不滿意的鏡頭才需要按需啟動 AI 質檢，批准修復產生新版本後會再次自動合併。"):t("采用版本已更新，成片已自动重新合并。","The adopted takes changed and the film was automatically reassembled.","採用テイクの更新後、映像を自動で再結合しました。","採用版本已更新，成片已自動重新合併。")):t("当前采用版本已按分镜顺序合并。","The currently adopted takes were assembled in storyboard order.","現在の採用テイクを絵コンテ順に結合しました。","目前採用版本已按分鏡順序合併。"));
    }catch(e){setError((e as Error).message);}finally{setMerging(false);}
  };
  const openProductionFilmFolder=()=>run(t("打开文件位置","Open film location","映像の保存場所を開く","開啟檔案位置"),async()=>{
    if(!production)throw new Error("No production is open.");
    const result=await api("/productions/"+production.id+"/film/open",{},undefined,"POST") as {path:string};
    setNotice(t("已在资源管理器打开：","Opened in Explorer: ","エクスプローラーで開きました：","已在檔案總管開啟：")+result.path);
  });
  useEffect(()=>{
    if(!production?.id){setOutputs(null);return;}
    let active=true;
    const poll=async()=>{try{const value=await api("/productions/"+production.id+"/outputs") as ProductionOutputs;if(active)setOutputs(value);}catch{/* Keep editing while ComfyUI or a result is unavailable. */}};
    void poll();
    const timer=outputsNeedPolling?window.setInterval(()=>void poll(),5000):null;
    return()=>{active=false;if(timer!==null)window.clearInterval(timer);};
  },[production?.id,outputsNeedPolling]);
  useEffect(()=>{
    if(busyRef.current||production?.task_state==="paused"||bulkAction||automationActive||!outputs?.all_ready||outputs.quality_pending_count>0||outputs.quality_batch?.status==="running"||outputs.active_jobs>0||outputs.uncertain_jobs>0||outputs.final_ready||!outputs.signature||merging)return;
    if(autoMergeAttempt.current===outputs.signature)return;
    autoMergeAttempt.current=outputs.signature;void buildFilm(true);
  },[production?.task_state,outputs?.all_ready,outputs?.quality_pending_count,outputs?.quality_batch?.status,outputs?.active_jobs,outputs?.uncertain_jobs,outputs?.final_ready,outputs?.signature,merging,bulkAction,automationActive]);

  const rebuildPrompt=(segment:Segment,useAI=true)=>run(useAI?t("用本地 LLM 重做视频提示词","Rebuild video prompt with local LLM","ローカルLLMで映像プロンプトを再作成","用本地 LLM 重做影片提示詞"):t("按当前结构重建视频提示词","Recompile current video prompt","現在の構造から映像プロンプトを再構築","按目前結構重建影片提示詞"),async()=>{
    let saved=await save();
    saved=await ensureSegmentCharacterImages(saved,segment.id);
    const result=await api("/productions/"+saved.id+"/segments/"+segment.id+"/prompt",{use_ai:useAI},undefined,"POST",{timeoutMs:900000}) as any;
    setProduction(result.production);setDraft(result.production);await refreshList();
    setNotice(t("第 "+segment.index+" 段视频提示词已更新，用时 "+formatSeconds(result.seconds)+"。","Clip "+segment.index+" video prompt updated in "+formatSeconds(result.seconds)+".","クリップ "+segment.index+" の映像プロンプトを "+formatSeconds(result.seconds)+" で更新しました。","第 "+segment.index+" 段影片提示詞已更新，用時 "+formatSeconds(result.seconds)+"。"));
  });
  const submitVideoWithPromptRepair=async(current:Production,target:Segment)=>{
    const submit=()=>api("/productions/"+current.id+"/segments/"+target.id+"/video",{request_id:crypto.randomUUID(),new_seed:true},undefined,"POST",{timeoutMs:180000}) as Promise<any>;
    try{return await submit();}
    catch(e){
      const reason=(e as Error).message;
      if(!reason.includes("directions inherited from an older clip")&&
          !reason.includes("outdated character-reference assignment")&&
          !reason.includes("production clip is stale"))throw e;
      setBusy(t("第 "+target.index+" 段安全检查：自动重建提示词","Clip "+target.index+" safety check: rebuilding its prompt","クリップ "+target.index+" の安全確認：プロンプトを再作成","第 "+target.index+" 段安全檢查：自動重建提示詞"));
      const repaired=await api("/productions/"+current.id+"/segments/"+target.id+"/prompt",{use_ai:true},undefined,"POST",{timeoutMs:900000}) as {production:Production};
      current=repaired.production;setProduction(current);setDraft(current);
      return await api("/productions/"+current.id+"/segments/"+target.id+"/video",{request_id:crypto.randomUUID(),new_seed:true},undefined,"POST",{timeoutMs:180000}) as any;
    }
  };
  const resolveUncertainVideoJobs=async(overview:ProductionOutputs,productionId:string)=>{
    const runIds=Array.from(new Set(overview.segments.flatMap(row=>row.candidates.filter(job=>job.status==="uncertain").map(job=>job.id))));
    if(!runIds.length)return overview;
    setBusy(t("正在核对中断的视频任务…","Checking interrupted video tasks…","中断した映像タスクを確認中…","正在核對中斷的影片任務…"));
    for(const runId of runIds)await api("/video/runs/"+runId+"/resolve",{},undefined,"POST",{timeoutMs:45000});
    const checked=await api("/productions/"+productionId+"/outputs") as ProductionOutputs;
    setOutputs(checked);return checked;
  };
  const generateVideo=(segment:Segment)=>{
    const existingRow=outputs?.segments.find(row=>row.segment_id===segment.id);
    const hasExistingTake=!!segment.last_video_run_id||!!existingRow?.candidates.some(job=>job.status==="succeeded"&&job.video_url);
    const targetLabel=t(
      "第 "+segment.index+" 段《"+segment.title+"》",
      "clip "+segment.index+" “"+segment.title+"”",
      "クリップ "+segment.index+"「"+segment.title+"」",
      "第 "+segment.index+" 段《"+segment.title+"》",
    );
    if(hasExistingTake&&!window.confirm(t(
      "即将重新生成"+targetLabel+"的视频，并创建一个新版本；旧版本会保留。请核对段号后继续。",
      "Regenerate the video for "+targetLabel+" and create a new take? The previous take is kept. Verify the clip number before continuing.",
      targetLabel+" の映像を再生成し、新しいテイクを作成します。旧版は保持されます。クリップ番号を確認して続行してください。",
      "即將重新生成"+targetLabel+"的影片，並建立一個新版本；舊版本會保留。請核對段號後繼續。",
    )))return;
    return run(t("提交 "+targetLabel+" 视频","Submit "+targetLabel+" video",targetLabel+" の映像を送信","提交 "+targetLabel+" 影片"),async()=>{
    let saved=await save();
    saved=await ensureSegmentCharacterImages(saved,segment.id);
    let target=saved.segments.find(item=>item.id===segment.id)||segment;
    if(segmentNeedsVideoPrompt(target)){
      setBusy(t("先更新本段视频提示词","Updating this clip's prompt first","先にこのクリップのプロンプトを更新","先更新本段影片提示詞"));
      const prompted=await api("/productions/"+saved.id+"/segments/"+segment.id+"/prompt",{use_ai:true},undefined,"POST",{timeoutMs:900000}) as {production:Production};
      saved=prompted.production;setProduction(saved);setDraft(saved);
      target=saved.segments.find(item=>item.id===segment.id)||target;
    }
    setBusy(t("正在提交 "+targetLabel+" 视频","Submitting "+targetLabel+" video",targetLabel+" の映像を送信中","正在提交 "+targetLabel+" 影片"));
    const result=await submitVideoWithPromptRepair(saved,target);
    setProduction(result.production);setDraft(result.production);await refreshOutputs(saved.id,true);await refreshList();
    setNotice(t(targetLabel+"已提交到 ComfyUI；可以在下方结果区查看进度或停止。",targetLabel+" was submitted to ComfyUI. Track or stop it in the results below.",targetLabel+" をComfyUIへ送信しました。下の結果で進捗確認・停止ができます。",targetLabel+"已提交到 ComfyUI；可在下方結果區查看進度或停止。"));
  });
  };
  const generateAllPrompts=async(force=false)=>{
    if(busyRef.current||!production?.segments.length)return;
    pauseRequestedRef.current=false;
    busyRef.current=true;setBulkAction(force?"redo-prompts":"prompts");setError("");setNotice("");
    try{
      let current=await save();
      const targets=videoPromptTargets(current.segments,force);
      if(!targets.length){
        setNotice(t("全部片段已有与当前分镜同步的视频提示词，无需重复生成。","Every clip already has a video prompt synced to the current storyboard.","全クリップの映像プロンプトは現在の絵コンテと同期済みです。","全部片段已有與目前分鏡同步的影片提示詞，無需重複生成。"));
        return;
      }
      for(let i=0;i<targets.length;i++){
        stopIfPauseRequested();
        const target=current.segments.find(item=>item.id===targets[i].id)||targets[i];
        setBusy(t("批量生成视频提示词：第 "+(i+1)+"/"+targets.length+" 段","Generating video prompts: "+(i+1)+"/"+targets.length,"映像プロンプトを一括生成："+(i+1)+"/"+targets.length,"批量生成影片提示詞：第 "+(i+1)+"/"+targets.length+" 段"));
        const result=await api("/productions/"+current.id+"/segments/"+target.id+"/prompt",{use_ai:true},undefined,"POST",{timeoutMs:900000}) as any;
        current=result.production;setProduction(current);setDraft(current);
      }
      await refreshList();
      setNotice(force?t("已重新生成全部 "+targets.length+" 段视频提示词；旧视频记录保留，可按需重做视频。","Regenerated all "+targets.length+" prompts. Existing video history is retained; regenerate videos as needed.","全"+targets.length+"件のプロンプトを再生成しました。以前の映像履歴は保持されます。","已重新生成全部 "+targets.length+" 段影片提示詞；舊影片紀錄保留，可按需重做影片。"):
        t("已生成 "+targets.length+" 段视频提示词；已有有效提示词保持不变。","Generated "+targets.length+" video prompts; valid existing prompts were kept.",targets.length+"件の映像プロンプトを生成しました。既存の有効なプロンプトは保持しました。","已生成 "+targets.length+" 段影片提示詞；已有有效提示詞保持不變。"));
    }catch(e){if(isPauseRequestError(e))setNotice(queuePausedNotice());else setError((e as Error).message);}finally{busyRef.current=false;setBulkAction("");setBusy("");}
  };
  const generateAllVideos=async(force=false)=>{
    if(busyRef.current||!production?.segments.length)return;
    if(force&&!window.confirm(t("将顺序重新渲染本集全部 "+production.segments.length+" 段视频，可能耗时较长；旧视频版本会保留。继续吗？","Regenerate all "+production.segments.length+" clips in order? This may take a while; old takes will be kept.","全"+production.segments.length+"件の映像を順番に再生成します。時間がかかる場合があります。旧テイクは保持されます。続けますか？","將依序重新渲染本集全部 "+production.segments.length+" 段影片，可能耗時較長；舊影片版本會保留。繼續嗎？")))return;
    pauseRequestedRef.current=false;
    busyRef.current=true;setBulkAction(force?"redo-videos":"videos");setError("");setNotice("");
    try{
      let current=await save();
      let overview=await api("/productions/"+current.id+"/outputs") as ProductionOutputs;
      setOutputs(overview);
      if(overview.uncertain_jobs>0)overview=await resolveUncertainVideoJobs(overview,current.id);
      if(overview.active_jobs>0)throw new Error(t("已有视频任务正在运行，请等待或停止后再批量重做。","A video job is already running; wait or stop it before batch rendering.","映像処理中です。完了または停止後に再実行してください。","已有影片任務正在執行，請等待或停止後再批量重做。"));
      const targets=videoRenderTargets(current.segments,overview,force);
      if(!targets.length){
        setNotice(t("全部片段已有采用的视频版本，无需重复生成。","Every clip already has an adopted video take.","全クリップに採用済みの映像テイクがあります。","全部片段已有採用的影片版本，無需重複生成。"));
        return;
      }
      for(let i=0;i<targets.length;i++){
        stopIfPauseRequested();
        let target=current.segments.find(item=>item.id===targets[i].id)||targets[i];
        if(!force&&segmentHasCompletedVideo(target,overview))continue;
        if(segmentNeedsVideoPrompt(target)){
          setBusy(t("批量生成视频：先准备第 "+(i+1)+"/"+targets.length+" 段提示词","Generate all videos: preparing prompt "+(i+1)+"/"+targets.length,"映像一括生成：プロンプト準備 "+(i+1)+"/"+targets.length,"批量生成影片：先準備第 "+(i+1)+"/"+targets.length+" 段提示詞"));
          const promptResult=await api("/productions/"+current.id+"/segments/"+target.id+"/prompt",{use_ai:true},undefined,"POST",{timeoutMs:900000}) as any;
          current=promptResult.production;setProduction(current);setDraft(current);
          target=current.segments.find(item=>item.id===target.id)||target;
        }
        setBusy(t("批量生成视频：提交第 "+(i+1)+"/"+targets.length+" 段","Generate all videos: submitting "+(i+1)+"/"+targets.length,"映像一括生成：送信 "+(i+1)+"/"+targets.length,"批量生成影片：提交第 "+(i+1)+"/"+targets.length+" 段"));
        const submitted=await submitVideoWithPromptRepair(current,target);
        current=submitted.production;setProduction(current);setDraft(current);
        let job=submitted.run as ProductionVideoJob;
        while(["preparing","queued","running","uncertain"].includes(job.status)){
          setBusy(t("批量生成视频：第 "+(i+1)+"/"+targets.length+" 段正在渲染 · "+(job.stage||job.status),"Generate all videos: rendering "+(i+1)+"/"+targets.length+" · "+(job.stage||job.status),"映像一括生成："+(i+1)+"/"+targets.length+" を処理中・"+(job.stage||job.status),"批量生成影片：第 "+(i+1)+"/"+targets.length+" 段正在渲染 · "+(job.stage||job.status)));
          await sleep(5000);
          job=await api("/video/runs/"+job.id) as ProductionVideoJob;
          overview=await api("/productions/"+current.id+"/outputs") as ProductionOutputs;setOutputs(overview);
        }
        stopIfPauseRequested();
        if(job.status!=="succeeded")throw new Error(t("批量生成停在第 "+target.index+" 段：","Batch generation stopped at clip "+target.index+": ","一括生成はクリップ "+target.index+" で停止しました：","批量生成停在第 "+target.index+" 段：")+(job.error||job.stage||job.status));
        overview=await api("/productions/"+current.id+"/outputs") as ProductionOutputs;setOutputs(overview);
      }
      await refreshList();
      setNotice(force?t("已按顺序重新生成全部 "+targets.length+" 段视频；旧版本仍在生成记录中。","Regenerated all "+targets.length+" clips in order; old takes remain in the history.","全"+targets.length+"件の映像を順番に再生成しました。以前のテイクは履歴に残ります。","已依序重新生成全部 "+targets.length+" 段影片；舊版本仍保留在紀錄中。"):
        t("缺失的 "+targets.length+" 段视频已全部完成；原有完成版本未重复生成。","All "+targets.length+" missing videos are complete; existing takes were not regenerated.","不足していた "+targets.length+" 件の映像が完了しました。既存テイクは再生成していません。","缺失的 "+targets.length+" 段影片已全部完成；原有完成版本未重複生成。"));
    }catch(e){if(isPauseRequestError(e))setNotice(queuePausedNotice());else setError((e as Error).message);}finally{busyRef.current=false;setBulkAction("");setBusy("");await refreshOutputs(production?.id,true);}
  };
  const regenerateSelectedSegments=async()=>{
    if(busyRef.current||!production||!selectedSegmentIds.length)return;
    const requested=selectedClipTargets(production.segments,selectedSegmentIds);
    if(!requested.length)return;
    if(!window.confirm(t(
      "将依次更新选中的 "+requested.length+" 段视频提示词并重新生成视频。旧提示词、旧视频和旧成片都会保留；不会重新规划分镜。继续吗？",
      "Update prompts and rerender the "+requested.length+" selected clips in order? Existing prompts, takes and films are kept, and the storyboard will not be replanned.",
      "選択した "+requested.length+" 件のプロンプトを更新し、映像を順番に再生成します。旧プロンプト・テイク・完成版は保持され、絵コンテは再計画しません。続けますか？",
      "將依序更新選取的 "+requested.length+" 段影片提示詞並重新生成影片。舊提示詞、舊影片和舊成片都會保留；不會重新規劃分鏡。繼續嗎？")))return;
    pauseRequestedRef.current=false;busyRef.current=true;setBulkAction("selected");setError("");setNotice("");
    try{
      let current=await save();
      const targetIds=new Set(requested.map(segment=>segment.id));
      const targets=current.segments.filter(segment=>targetIds.has(segment.id));
      let overview=await api("/productions/"+current.id+"/outputs") as ProductionOutputs;
      setOutputs(overview);
      if(overview.uncertain_jobs>0)overview=await resolveUncertainVideoJobs(overview,current.id);
      if(overview.active_jobs>0)throw new Error(t("已有视频任务正在运行，请等待或停止后再处理选中分镜。","A video job is already running. Wait for it to finish or stop it before processing the selection.","映像処理中です。完了または停止後に選択クリップを処理してください。","已有影片任務正在執行，請等待或停止後再處理選取分鏡。"));
      for(let index=0;index<targets.length;index++){
        stopIfPauseRequested();
        current=await ensureSegmentCharacterImages(current,targets[index].id);
        let target=current.segments.find(segment=>segment.id===targets[index].id)||targets[index];
        setBusy(t("选中分镜 "+(index+1)+"/"+targets.length+"：更新第 "+target.index+" 段提示词","Selected clips "+(index+1)+"/"+targets.length+": updating prompt for clip "+target.index,"選択クリップ "+(index+1)+"/"+targets.length+"：クリップ "+target.index+" のプロンプトを更新","選取分鏡 "+(index+1)+"/"+targets.length+"：更新第 "+target.index+" 段提示詞"));
        const promptResult=await api("/productions/"+current.id+"/segments/"+target.id+"/prompt",{use_ai:true},undefined,"POST",{timeoutMs:900000}) as {production:Production};
        current=promptResult.production;setProduction(current);setDraft(current);
        target=current.segments.find(segment=>segment.id===target.id)||target;
        setBusy(t("选中分镜 "+(index+1)+"/"+targets.length+"：生成第 "+target.index+" 段视频","Selected clips "+(index+1)+"/"+targets.length+": rendering clip "+target.index,"選択クリップ "+(index+1)+"/"+targets.length+"：クリップ "+target.index+" を生成","選取分鏡 "+(index+1)+"/"+targets.length+"：生成第 "+target.index+" 段影片"));
        const submitted=await submitVideoWithPromptRepair(current,target);
        current=submitted.production;setProduction(current);setDraft(current);
        let job=submitted.run as ProductionVideoJob;
        while(["preparing","queued","running","uncertain"].includes(job.status)){
          await sleep(5000);job=await api("/video/runs/"+job.id) as ProductionVideoJob;
          overview=await api("/productions/"+current.id+"/outputs") as ProductionOutputs;setOutputs(overview);
        }
        stopIfPauseRequested();
        if(job.status!=="succeeded")throw new Error(t("选中分镜批量重做停在第 "+target.index+" 段：","Selected rebuild stopped at clip "+target.index+": ","選択クリップの再生成はクリップ "+target.index+" で停止しました：","選取分鏡批量重做停在第 "+target.index+" 段：")+(job.error||job.stage||job.status));
        setSelectedSegmentIds(value=>value.filter(id=>id!==target.id));
      }
      overview=await api("/productions/"+current.id+"/outputs") as ProductionOutputs;setOutputs(overview);
      let assembled=false;
      if(overview.all_ready&&overview.quality_ready&&overview.active_jobs===0&&overview.uncertain_jobs===0){
        setBusy(t("选中分镜已重做：正在合并最新版成片","Selected clips rebuilt: assembling the updated film","選択クリップの再生成完了：最新版を結合中","選取分鏡已重做：正在合併最新版成片"));
        overview=await api("/productions/"+current.id+"/film",{},undefined,"POST",{timeoutMs:1800000}) as ProductionOutputs;
        setOutputs(overview);assembled=overview.final_ready;
      }
      await refreshList();
      setNotice(assembled?t(
        "选中的 "+targets.length+" 段已完成提示词更新和视频重做，并已与其余采用版本合并为最新版成片；旧提示词、视频和成片仍保留。",
        "Updated prompts and rendered all "+targets.length+" selected clips, then assembled them with the other adopted takes into the latest film. Earlier prompts, takes and films remain available.",
        "選択した "+targets.length+" 件のプロンプトと映像を更新し、他の採用テイクと合わせて最新版を結合しました。旧プロンプト・テイク・完成版も保持されています。",
        "選取的 "+targets.length+" 段已完成提示詞更新和影片重做，並已與其餘採用版本合併為最新版成片；舊提示詞、影片和成片仍保留。"
      ):t(
        "选中的 "+targets.length+" 段已完成提示词更新和视频重做；旧版本仍可查看。其余片段尚未全部具备采用版本，因此暂未生成新成片。",
        "Updated prompts and rendered all "+targets.length+" selected clips. Earlier versions remain available. Some other clips still lack adopted takes, so no new film was assembled yet.",
        "選択した "+targets.length+" 件のプロンプト更新と映像再生成が完了しました。旧版も保持されています。他のクリップに採用テイクが不足しているため、新しい完成版はまだ結合していません。",
        "選取的 "+targets.length+" 段已完成提示詞更新和影片重做；舊版本仍可查看。其餘片段尚未全部具備採用版本，因此暫未生成新成片。"
      ));
    }catch(e){if(isPauseRequestError(e))setNotice(queuePausedNotice());else setError((e as Error).message);}
    finally{busyRef.current=false;setBulkAction("");setBusy("");await refreshOutputs(production.id,true);}
  };
  const generateEpisodeFilm=async(options:{full?:boolean;regenerateAll?:boolean}={})=>{
    const regenerateAll=!!options.regenerateAll;
    const full=!!options.full||regenerateAll||authoredTimingNeedsUpdate;
    if(busyRef.current||!production||(!full&&!production.segments.length))return;
    if(episodeDurationInvalid){setProductionPage("script");setError(episodeDurationError);return;}
    if(full&&!production.brief.trim()){setError(t("请先填写并保存故事原文 / 剧本。","Add and save the source story or screenplay first.","先に原作ストーリー／脚本を入力して保存してください。","請先填寫並儲存故事原文／劇本。"));return;}
    const confirmation=authoredTimingNeedsUpdate?t(
      "将按原稿时码重新规划本集分镜，对齐旁白，然后生成新版视频并自动合片。以前的提示词、视频和成片仍会保留。继续吗？",
      "Replan the episode from the screenplay timecodes, align narration, render new takes and assemble a new cut. Existing prompts, takes and films are retained. Continue?",
      "原稿の時刻からこの話を再計画し、ナレーションを合わせて新しいテイクを作成・結合します。以前のプロンプト・映像・完成版は保持します。続けますか？",
      "將依原稿時碼重新規劃本集分鏡，對齊旁白，然後生成新版影片並自動合片。以前的提示詞、影片和成片仍會保留。繼續嗎？"
    ):regenerateAll?t(
      "将按当前保存的剧本、分镜、角色卡和设置，重新生成本集全部提示词与全部视频，并自动合并新版成片。旧提示词、旧视频和旧成片都会保留；已手工编辑的分镜不会无故重规划。继续吗？",
      "Regenerate every prompt and video in this episode from the currently saved script, storyboard, cards and settings, then assemble a new cut automatically. Earlier prompts, takes and films remain available; manually edited storyboard clips are not replanned without cause. Continue?",
      "現在保存されている脚本・絵コンテ・人物カード・設定から、この話の全プロンプトと全映像を再生成し、新版を自動結合します。以前のプロンプト・映像・完成版は保持され、手動編集した絵コンテは理由なく再計画されません。続けますか？",
      "將依目前儲存的劇本、分鏡、角色卡和設定，重新生成本集全部提示詞與全部影片，並自動合併新版成片。舊提示詞、舊影片和舊成片都會保留；已手動編輯的分鏡不會無故重新規劃。繼續嗎？"
    ):production.auto_prompt_repair?t("将为当前集依次补全文字卡、规划缺失分镜、检查并生成准确提示词，然后连续生成全部缺失视频并自动合并初版。看完初版后，你再按需启动单个或批量 AI 质检并决定是否修复；已有成果不会重复覆盖。继续吗？","Complete text cards and missing storyboard shots, verify and build accurate prompts, then continuously render every missing video and assemble the initial cut automatically. After watching that cut, optionally start AI QC for individual or multiple takes and decide whether to repair them. Existing work is preserved. Continue?","文章カードと不足分の絵コンテを補完し、正確なプロンプトを検査・生成してから不足映像を連続生成し、初版を自動結合します。初版確認後、必要なテイクだけ個別または一括でAI検査し、修正するか決められます。既存成果は保持されます。続けますか？","將為目前集依序補全文字卡、規劃缺失分鏡、檢查並生成準確提示詞，然後連續生成全部缺失影片並自動合併初版。看完初版後，再按需啟動單個或批量 AI 質檢並決定是否修復；已有成果不會重複覆蓋。繼續嗎？"):t("当前已启用提示词快速模式：补齐文字卡与分镜后，每段提示词只生成一次，不做自动检查和修复，随后直接连续生成视频并合并初版。继续吗？","Prompt fast mode is enabled. After completing cards and storyboards, each prompt is generated once without automatic review or repair, then videos render continuously and the initial cut is assembled. Continue?","プロンプト高速モードが有効です。カードと絵コンテを補完後、各プロンプトを1回だけ生成し、自動検査・修正を省略して映像を連続生成し、初版を結合します。続けますか？","目前已啟用提示詞快速模式：補齊文字卡與分鏡後，每段提示詞只生成一次，不做自動檢查和修復，隨後直接連續生成影片並合併初版。繼續嗎？");
    if(full&&!window.confirm(confirmation))return;
    pauseRequestedRef.current=false;
    busyRef.current=true;setBulkAction(regenerateAll?"regenerate-all":full?"full":"all");setError("");setNotice("");
    let currentId=production.id;
    try{
      if(full)setBusy(t("全流程 · 第 1/6 步：保存并检查项目","Full run · Step 1/6: save and check project","全工程・ステップ1/6：保存と確認","全流程 · 第 1/6 步：儲存並檢查專案"));
      let current=await save();currentId=current.id;
      stopIfPauseRequested();
      if(full){
        if(current.task_state==="paused")throw new Error(t("当前任务已暂停，请先恢复后再运行全流程。","This task is paused. Resume it before starting the full run.","このタスクは一時停止中です。再開してから全工程を実行してください。","目前任務已暫停，請先恢復後再執行全流程。"));

        setBusy(t("全流程 · 第 2/6 步：补全文字卡","Full run · Step 2/6: complete text cards","全工程・ステップ2/6：文章カードを補完","全流程 · 第 2/6 步：補全文字卡"));
        current=await runFullPreparationStep("cards",current.id,()=>
          api("/productions/"+current.id+"/cards/plan",{force:false},undefined,"POST",{timeoutMs:900000}) as Promise<Production>);
        setProduction(current);setDraft(current);
        stopIfPauseRequested();

        if(!current.episodes.length){
          setBusy(t("全流程 · 第 3/6 步：规划剧集","Full run · Step 3/6: plan episode","全工程・ステップ3/6：エピソード計画","全流程 · 第 3/6 步：規劃劇集"));
          current=await runFullPreparationStep("episodes",current.id,()=>
            api("/productions/"+current.id+"/episodes/plan",{use_ai:true},undefined,"POST",{timeoutMs:900000}) as Promise<Production>);
          setProduction(current);setDraft(current);setOpenEpisodeId(current.episodes[0]?.id||null);
          stopIfPauseRequested();
        }
        if(!fullRunPreparationComplete("storyboard",current)){
          setBusy(t("全流程 · 第 3/6 步：拆分当前集分镜","Full run · Step 3/6: plan current episode clips","全工程・ステップ3/6：現在話をクリップ化","全流程 · 第 3/6 步：拆分目前集分鏡"));
          current=await runFullPreparationStep("storyboard",current.id,()=>
            api("/productions/"+current.id+"/plan",{use_ai:true},undefined,"POST",{timeoutMs:480000}) as Promise<Production>);
          setProduction(current);setDraft(current);setKeyframeSuggestions([]);
          stopIfPauseRequested();
        }
        if(!current.segments.length)throw new Error(t("没有生成可制作的分镜，请先检查剧本内容和剧集规划。","No producible storyboard clips were created. Check the screenplay and episode plan.","制作可能なクリップが作成されませんでした。脚本とエピソード計画を確認してください。","沒有生成可製作的分鏡，請先檢查劇本內容和劇集規劃。"));
        setProductionPage("storyboard");await refreshList();
      }
      let overview=await api("/productions/"+current.id+"/outputs") as ProductionOutputs;
      setOutputs(overview);
      if(overview.uncertain_jobs>0)overview=await resolveUncertainVideoJobs(overview,current.id);
      if(overview.active_jobs>0)throw new Error(t("已有视频任务正在运行。请等待它完成或先停止，再启动一键生成。","A video job is already running. Wait for it to finish or stop it before starting one-click production.","映像タスクが実行中です。完了を待つか停止してから一括制作を開始してください。","已有影片任務正在執行。請等待完成或先停止，再啟動一鍵生成。"));

      if(current.auto_keyframes_enabled){
        if(!models.includes(current.auto_keyframe_model))throw new Error(t("已开启自动补关键帧，但选定的本地生图模型当前不可用。请先在设置检查 ComfyUI 和模型。","Automatic keyframes are on, but the selected local image model is unavailable. Check ComfyUI and the model in Settings.","自動キーフレームが有効ですが、選択した画像モデルを利用できません。設定でComfyUIとモデルを確認してください。","已開啟自動補關鍵影格，但選定的本地生圖模型目前不可用。請先在設定檢查 ComfyUI 和模型。"));
        const review=await api("/productions/"+current.id+"/keyframe-suggestions") as {suggestions:{segment_id:string;index:number;prompt:string}[]};
        for(let i=0;i<review.suggestions.length;i++){
          stopIfPauseRequested();
          const suggestion=review.suggestions[i];
          setBusy(full?t("全流程 · 第 4/6 步：补环境关键帧 "+(i+1)+"/"+review.suggestions.length,"Full run · Step 4/6: environment keyframe "+(i+1)+"/"+review.suggestions.length,"全工程・ステップ4/6：背景キーフレーム "+(i+1)+"/"+review.suggestions.length,"全流程 · 第 4/6 步：補環境關鍵影格 "+(i+1)+"/"+review.suggestions.length):t("一键生成 · 补环境关键帧 "+(i+1)+"/"+review.suggestions.length,"One-click · environment keyframe "+(i+1)+"/"+review.suggestions.length,"一括制作・背景キーフレーム "+(i+1)+"/"+review.suggestions.length,"一鍵生成 · 補環境關鍵影格 "+(i+1)+"/"+review.suggestions.length));
          await api("/productions/"+current.id+"/segments/"+suggestion.segment_id+"/image",{
            request_id:crypto.randomUUID(),prompt:suggestion.prompt,model:current.auto_keyframe_model,
            ...productionKeyframeSize(current.video_aspect_ratio),seed:Math.floor(Math.random()*4294967296)},undefined,"POST",{timeoutMs:90000});
          let completed=false;
          for(let attempt=0;attempt<600;attempt++){
            const state=await api("/productions/"+current.id+"/segments/"+suggestion.segment_id+"/image/sync",{}) as {run:{status:string;error?:string};production:Production};
            current=state.production;setProduction(current);setDraft(current);
            if(state.run.status==="succeeded"){completed=true;break;}
            if(["failed","cancelled","paused"].includes(state.run.status))throw new Error(state.run.error||t("自动关键帧生成失败，视频尚未提交。","Automatic keyframe failed; no video has been submitted yet.","自動キーフレームが失敗しました。映像はまだ送信されていません。","自動關鍵影格失敗，影片尚未提交。"));
            await sleep(1500);
          }
          if(!completed)throw new Error(t("自动关键帧仍在运行；已暂停一键流程，请稍后刷新项目。","The keyframe is still running. One-click production stopped; refresh the project later.","キーフレームは処理中です。一括制作を停止したので後で更新してください。","自動關鍵影格仍在執行；已暫停一鍵流程，請稍後重新整理專案。"));
          stopIfPauseRequested();
        }
      }

      const requiredCharacterNames=new Set(current.segments.flatMap(segment=>segment.card_selection.characters)
        .map(name=>name.trim().toLocaleLowerCase()).filter(Boolean));
      const missingCharacterImages=current.cards.characters.filter(card=>
        !card.asset_ids.length&&requiredCharacterNames.has(card.name.trim().toLocaleLowerCase()));
      if(missingCharacterImages.length){
        const activeImageModel=await resolveImageModel();
        for(let i=0;i<missingCharacterImages.length;i++){
          stopIfPauseRequested();
          const card=current.cards.characters.find(item=>item.id===missingCharacterImages[i].id)||missingCharacterImages[i];
          setBusy(t("一键生成 · 补角色身份图 "+(i+1)+"/"+missingCharacterImages.length,"One-click · character identity "+(i+1)+"/"+missingCharacterImages.length,"一括制作・キャラクター画像 "+(i+1)+"/"+missingCharacterImages.length,"一鍵生成 · 補角色身份圖 "+(i+1)+"/"+missingCharacterImages.length));
          current=await produceCardImage(current,"characters",card,activeImageModel);
        }
      }

      stopIfPauseRequested();
      setBusy(regenerateAll?t("正在启动整集重新生成","Starting full-episode regeneration","全編再生成を開始中","正在啟動整集重新生成"):full?t("全流程 · 已交给后台持续制作","Full run · handing off to the durable background queue","全工程・バックグラウンドキューへ引き継ぎ","全流程 · 已交給背景持續製作"):t("正在启动可恢复的一键任务","Starting the resumable episode queue","再開可能な一括タスクを開始中","正在啟動可恢復的一鍵任務"));
      const queued=await api("/productions/"+current.id+"/automation/start",{merge:true,review:false,regenerate_all:regenerateAll},undefined,"POST",{timeoutMs:30000}) as {automation:ProductionAutomation;production:Production;outputs:ProductionOutputs};
      current=queued.production;overview=queued.outputs;
      setProduction(current);setDraft(current);setOutputs(overview);setProductionPage("output");await refreshList();
      setNotice(regenerateAll?t(
        "整集重新生成已在后台启动。系统会依次更新全部提示词、生成全部新版视频并自动合并；旧提示词、旧视频和旧成片仍可追溯。",
        "Full-episode regeneration has started in the background. Every prompt and video will be replaced in sequence and a new cut assembled automatically; earlier prompts, takes and films remain available.",
        "全編再生成をバックグラウンドで開始しました。全プロンプトと映像を順に更新して新版を自動結合し、以前のプロンプト・映像・完成版も保持します。",
        "整集重新生成已在背景啟動。系統會依序更新全部提示詞、生成全部新版影片並自動合併；舊提示詞、舊影片和舊成片仍可追溯。"
      ):current.auto_prompt_repair?t(
        "后台任务已启动。所有提示词先通过生成前检查，再连续渲染缺失视频并在后台自动合并初版；不会逐段运行生成后质检。看完初版后，再到“视频与成片”按需启动单个或批量 AI 质检和修复。",
        "The durable background run has started. All prompts pass pre-render checks first, then missing videos render continuously and the initial cut is assembled in the background. Post-render QC does not interrupt generation. After watching the cut, optionally start AI QC and repairs in Videos & Film.",
        "バックグラウンド処理を開始しました。全プロンプトを生成前検査した後、不足映像を連続生成して初版を自動結合します。生成後検査で途中停止しません。初版確認後、映像と完成版で必要なテイクだけAI検査・修正できます。",
        "背景任務已啟動。所有提示詞先通過生成前檢查，再連續渲染缺失影片並在背景自動合併初版；不會逐段執行生成後質檢。看完初版後，再到「影片與成片」按需啟動單個或批量 AI 質檢和修復。"):t("后台快速流程已启动。每段提示词只生成一次，不运行自动检查或修复；随后连续渲染缺失视频并自动合并初版。","The fast background run has started. Each prompt is generated once without automatic review or repair, then missing videos render continuously and the initial cut is assembled.","高速バックグラウンド処理を開始しました。各プロンプトを1回だけ生成し、自動検査・修正を省略して不足映像を連続生成し、初版を結合します。","背景快速流程已啟動。每段提示詞只生成一次，不執行自動檢查或修復；隨後連續渲染缺失影片並自動合併初版。"));
    }catch(e){
      const reason=(e as Error).message;
      if(isPauseRequestError(e)){setNotice(queuePausedNotice());}
      else if(e instanceof ApiTimeoutError){
        setBusy(t("正在自动核对后台任务…","Reconciling the background task…","バックグラウンド処理を自動確認中…","正在自動核對背景任務…"));
        const recovered=await monitorTimedOutRequest(currentId);
        const reconciled=recovered.snapshot?.overview;
        if(recovered.error)setError(t(
          "一键流程的后台步骤失败，已完成内容仍然保留。原因：",
          "A background step in one-click production failed; completed work remains saved. Reason: ",
          "一括制作のバックグラウンド処理が失敗しました。完了済み内容は保持されています。理由：",
          "一鍵流程的背景步驟失敗，已完成內容仍然保留。原因："
        )+recovered.error);
        else if(recovered.kind==="automation"&&reconciled?.automation&&["running","retrying"].includes(reconciled.automation.status)){
          setNotice(t(
            "前端等待超时，但后台一键任务已经确认在运行。无需重按；页面会继续刷新进度。",
            "The browser wait timed out, but the background one-click run is confirmed active. Do not submit it again; this page will keep refreshing its progress.",
            "画面の待機はタイムアウトしましたが、バックグラウンドの一括処理は実行中です。再送せず、このページの進捗更新を待ってください。",
            "前端等待逾時，但背景一鍵任務已確認正在執行。無需重按；頁面會繼續重新整理進度。"));
        }else if(recovered.kind==="video"||recovered.kind==="quality")setNotice(t(
          "长请求已经进入后台处理，页面会自动更新后续进度，无需重新启动。",
          "The long request is now running in the background. This page will update subsequent progress automatically; do not restart it.",
          "長い処理はバックグラウンドへ移行しました。以後の進捗は自動更新されるため、再起動は不要です。",
          "長請求已進入背景處理，頁面會自動更新後續進度，無需重新啟動。"
        ));
        else if(recovered.snapshot)setNotice(t(
          "超时后的服务器处理已结束，项目状态已自动刷新；如仍有缺失，点“继续完成本集”会从缺失处接着做。",
          "The timed-out server work has finished and the project was refreshed automatically. If anything is still missing, Resume episode continues from that point.",
          "タイムアウト後のサーバー処理が終了し、プロジェクトを自動更新しました。不足が残る場合は「この話を続行」で続きから再開できます。",
          "逾時後的伺服器處理已結束，專案狀態已自動重新整理；如仍有缺失，點「繼續完成本集」會從缺失處接著做。"
        ));
        else setNotice(timeoutMessage());
      }
      else setError(t(
        "一键流程已暂停，已经完成的提示词和视频均已保存。请确认 H3 Studio 与 ComfyUI 正在运行，再点“继续完成本集”即可从缺失处接着做。原因：",
        "One-click production paused. Completed prompts and videos are saved. Make sure H3 Studio and ComfyUI are running, then choose Resume episode to continue only the missing work. Reason: ",
        "一括制作を中断しました。完了済みのプロンプトと映像は保存されています。H3 Studio と ComfyUI を起動し、「この話を続行」で不足分から再開してください。理由：",
        "一鍵流程已暫停，已完成的提示詞和影片均已儲存。請確認 H3 Studio 與 ComfyUI 正在執行，再點「繼續完成本集」即可從缺失處接著做。原因："
      )+reason);
    }finally{setMerging(false);busyRef.current=false;setBulkAction("");setBusy("");await refreshOutputs(currentId,true);}
  };
  const upgradeLegacyClips=async()=>{
    if(!production||!legacyUpgradeCount)return;
    if(!window.confirm(t("将把 "+legacyUpgradeCount+" 段旧版工程升级到当前分镜与连续性规则，并为这些段生成新提示词和新视频。旧视频和旧成片仍会保留。继续吗？","Upgrade "+legacyUpgradeCount+" legacy clip projects to the current storyboard and continuity rules and create new prompts and takes? Existing videos and films will remain available.",legacyUpgradeCount+" 件の旧版クリップを現在の絵コンテと連続性ルールへ更新し、新しいプロンプトと映像を作成します。旧映像と旧完成版は保持されます。続けますか？","將把 "+legacyUpgradeCount+" 段舊版工程升級到目前分鏡與連續性規則，並為這些片段生成新提示詞和新影片。舊影片和舊成片仍會保留。繼續嗎？")))return;
    await generateEpisodeFilm();
  };
  const stopVideo=async(job:ProductionVideoJob)=>{
    const action=async()=>{
    await api("/video/runs/"+job.id+"/cancel",{},undefined,"POST",{timeoutMs:30000});
    await refreshOutputs(production?.id,true);
    setNotice(t("当前视频任务已停止。ComfyUI 视频无法从中点恢复；可回到该片段重新生成。","The current video task was stopped. ComfyUI cannot resume mid-render; regenerate that clip when ready.","現在の映像タスクを停止しました。途中再開はできないため、必要ならクリップを再生成してください。","目前影片任務已停止。ComfyUI 無法從中點恢復；可回到該片段重新生成。"));
    };
    if(bulkAction==="videos"||bulkAction==="redo-videos"||bulkAction==="selected"||bulkAction==="all"||bulkAction==="full"||bulkAction==="regenerate-all"){
      try{await action();}catch(e){setError((e as Error).message);}
      return;
    }
    await run(t("停止当前视频任务","Stop current video task","現在の映像タスクを停止","停止目前影片任務"),action);
  };
  const uploadSegmentKeyframe=(segment:Segment,file:File)=>run(t("上传片段专属关键帧","Upload clip-only keyframe","クリップ専用キーフレームを追加","上傳片段專屬關鍵影格"),async()=>{
    const saved=await save();const form=new FormData();form.append("file",file);
    const result=await api("/productions/"+saved.id+"/segments/"+segment.id+"/assets",undefined,form,"POST",{timeoutMs:90000}) as any;
    setProduction(result.production);setDraft(result.production);await refreshList();
    setNotice(t("关键帧只绑定到第 "+segment.index+" 段，不会进入全项目卡库，也不会占用其它片段。","The keyframe belongs only to clip "+segment.index+"; it is not added to the shared card library or other clips.","キーフレームはクリップ "+segment.index+" 専用です。共有カード庫や他のクリップには入りません。","關鍵影格只綁定到第 "+segment.index+" 段，不會進入全專案卡庫，也不會佔用其他片段。"));
  });
  const removeSegmentKeyframe=(segment:Segment,assetId:string)=>run(t("移除片段关键帧","Remove clip keyframe","クリップのキーフレームを外す","移除片段關鍵影格"),async()=>{
    if(!production)return;
    const value=await apiPatch("/productions/"+production.id+"/segments/"+segment.id+"/assets/"+assetId,{attached:false}) as Production;
    setProduction(value);setDraft(value);await refreshList();
  });

  const generateImage=(segment:Segment)=>run(t("生成第 "+segment.index+" 段关键帧","Generate keyframe for clip "+segment.index,"クリップ "+segment.index+" のキーフレームを生成","生成第 "+segment.index+" 段關鍵影格"),async()=>{
    if(!models.length)throw new Error(t("没有检测到可用的本地生图工作流。请先启动 ComfyUI，并安装所需节点/模型。","No local image workflow was detected. Start ComfyUI and install the required nodes and models.","ローカル画像ワークフローが見つかりません。ComfyUIを起動し、必要なノードとモデルをインストールしてください。","沒有偵測到可用的本地生圖工作流。請先啟動 ComfyUI，並安裝所需節點/模型。"));
    const saved=await save();
    await api("/productions/"+saved.id+"/segments/"+segment.id+"/image",{
      request_id:crypto.randomUUID(),prompt:segment.image_prompt,model:imageModel,
      ...productionKeyframeSize(saved.video_aspect_ratio),seed:Math.floor(Math.random()*4294967296)});
    for(let i=0;i<600;i++){
      const state=await api("/productions/"+saved.id+"/segments/"+segment.id+"/image/sync",{});
      setProduction(state.production);
      if(state.run.status==="succeeded"){setNotice(t("第 "+segment.index+" 段关键帧已生成并绑定。","Keyframe for clip "+segment.index+" was generated and attached.","クリップ "+segment.index+" のキーフレームを生成して紐付けました。","第 "+segment.index+" 段關鍵影格已生成並綁定。"));return;}
      if(["failed","cancelled","paused"].includes(state.run.status))throw new Error(state.run.error||t("本地关键帧生成没有完成。","Local keyframe generation did not finish.","ローカルキーフレーム生成が完了しませんでした。","本地關鍵影格生成沒有完成。"));
      await sleep(1500);
    }
    throw new Error(t("关键帧仍在 ComfyUI 中运行，请稍后刷新制作项目。","The keyframe is still running in ComfyUI. Refresh the production later.","キーフレームはComfyUIで処理中です。後で制作プロジェクトを更新してください。","關鍵影格仍在 ComfyUI 中執行，請稍後重新整理製作專案。"));
  });
  const analyseKeyframes=()=>run(t("本地 AI 分析关键帧","Local AI keyframe review","ローカルAIでキーフレームを分析","本地 AI 分析關鍵影格"),async()=>{
    const current=await save();const result=await api("/productions/"+current.id+"/keyframe-suggestions/analyse",{limit:32},undefined,"POST",{timeoutMs:900000}) as any;
    setKeyframeSuggestions(result.suggestions||[]);
    setNotice(result.warning||t("分析完成。请先检查并修改建议，再批量生图；不会自动占用显存。","Analysis complete. Review and edit the suggestions before batch generation; no GPU image job was started.","分析完了。候補を確認・編集してから一括生成してください。まだ画像処理は開始していません。","分析完成。請先檢查並修改建議，再批量生圖；不會自動佔用顯示記憶體。"));
  });
  const generateSuggestedKeyframes=()=>run(t("批量生成分镜关键帧","Batch storyboard keyframes","絵コンテ画像を一括生成","批量生成分鏡關鍵影格"),async()=>{
    if(!models.includes(imageModel))throw new Error(t("请先在设置里选择可用的本地生图配方。","Select an available local image recipe in Settings first.","先に設定で利用可能な画像レシピを選択してください。","請先在設定選擇可用的本地生圖配方。"));
    let current=await save();let remaining=[...keyframeSuggestions];
    for(let index=0;index<keyframeSuggestions.length;index++){
      const suggestion=keyframeSuggestions[index];
      const segment=current.segments.find(item=>item.id===suggestion.segment_id);
      if(!segment||segment.keyframe_asset_ids?.length||!suggestion.prompt.trim()){
        remaining=remaining.filter(item=>item.segment_id!==suggestion.segment_id);setKeyframeSuggestions(remaining);continue;
      }
      setBusy(t("生成关键帧 "+(index+1)+"/"+keyframeSuggestions.length,"Generating keyframe "+(index+1)+"/"+keyframeSuggestions.length,"画像生成 "+(index+1)+"/"+keyframeSuggestions.length,"生成關鍵影格 "+(index+1)+"/"+keyframeSuggestions.length));
      await api("/productions/"+current.id+"/segments/"+segment.id+"/image",{request_id:crypto.randomUUID(),prompt:suggestion.prompt,
        model:imageModel,...productionKeyframeSize(current.video_aspect_ratio),seed:Math.floor(Math.random()*4294967296)},undefined,"POST",{timeoutMs:90000});
      let finished=false;
      for(let attempt=0;attempt<600;attempt++){
        const state=await api("/productions/"+current.id+"/segments/"+segment.id+"/image/sync",{}) as {run:{status:string;error?:string};production:Production};
        current=state.production;setProduction(current);setDraft(current);
        if(state.run.status==="succeeded"){finished=true;break;}
        if(["failed","cancelled","paused"].includes(state.run.status))throw new Error(state.run.error||"Local keyframe generation stopped.");
        await sleep(1500);
      }
      if(!finished)throw new Error(t("关键帧仍在 ComfyUI 运行，请稍后刷新。","Keyframe is still running in ComfyUI; refresh later.","画像はComfyUIで処理中です。後で更新してください。","關鍵影格仍在 ComfyUI 執行，請稍後重新整理。"));
      remaining=remaining.filter(item=>item.segment_id!==segment.id);setKeyframeSuggestions(remaining);
    }
    setNotice(t("建议中的关键帧已完成；每段仍可单独修改、移除或再次生成。","Suggested keyframes are complete. Each clip can still be edited, removed or regenerated.","候補画像を生成しました。各クリップで編集・削除・再生成できます。","建議中的關鍵影格已完成；每段仍可單獨修改、移除或再次生成。"));
  });

  return <main className="production-studio" lang={uiLanguage}>
    <header className="production-hero">
      <div><span className="eyebrow">{t("H3 本地剧本制作","H3 STORY PRODUCTION · LOCAL","H3 ローカル脚本制作","H3 本地劇本製作")}</span><h1>{production?.title||t("剧本制作中心","Story production","脚本制作センター","劇本製作中心")}</h1>
        <p>{production?t("剧本、资产卡、分镜和视频各自分区；统一设置不会占用创作页面。","Script, cards, storyboards and video each have their own workspace. Shared settings stay out of the creative pages.","脚本・素材カード・絵コンテ・映像を分け、共通設定は制作画面を圧迫しません。","劇本、資產卡、分鏡和影片各自分區；統一設定不會佔用創作頁面。"):t("先建立剧集 / 片段，再配置卡组、规划剧集和制作视频。每段按剧情动态控制在 5–15 秒。","Create an episode / clip part first, then configure cards, plan episodes and produce video. Each clip is timed dynamically from 5–15 seconds.","エピソード／クリップを作成し、カード、エピソード、映像の順に進めます。各クリップは5〜15秒で動的に設計されます。","先建立劇集／片段，再設定卡組、規劃劇集和製作影片。每段依劇情動態控制在 5–15 秒。")}</p></div>
      <div className="production-hero-actions"><button className={productionPage==="projects"?"active":""} onClick={()=>setProductionPage("projects")}><FolderOpen size={17}/>{t("剧集 / 片段","Episodes / Clips","エピソード／クリップ","劇集／片段")}</button><button className={productionPage==="series"?"active":""} onClick={()=>setProductionPage("series")}><Film size={17}/>{t("剧本管理","Script management","脚本管理","劇本管理")}</button><button className={productionPage==="videos"?"active":""} onClick={()=>setProductionPage("videos")}><Video size={17}/>{t("视频一览","Video overview","映像一覧","影片一覽")}</button><button className={productionPage==="cardsets"?"active":""} onClick={()=>setProductionPage("cardsets")}><BookOpen size={17}/>{t("角色资料库","Character library","キャラクター資料庫","角色資料庫")}</button><button className={productionPage==="settings"?"active":""} onClick={()=>setProductionPage("settings")}><Settings2 size={17}/>{t("设置","Settings","設定","設定")}</button></div>
    </header>
    {production&&<nav className="production-steps" aria-label={t("制作流程","Production workflow","制作フロー","製作流程")}>
      <button className={productionPage==="script"?"active":""} onClick={()=>setProductionPage("script")}><b>1</b><span>{t("片段与剧本","Clip & script","クリップ・脚本","片段與劇本")}</span></button>
      <button className={productionPage==="assets"?"active":""} onClick={()=>setProductionPage("assets")}><b>2</b><span>{t("卡组与角色","Cards & cast","カードと人物","卡組與角色")}</span></button>
      <button className={productionPage==="episodes"?"active":""} onClick={()=>setProductionPage("episodes")}><b>3</b><span>{t("剧集规划","Episode plan","エピソード計画","劇集規劃")}</span></button>
      <button className={productionPage==="storyboard"?"active":""} onClick={()=>setProductionPage("storyboard")}><b>4</b><span>{t("分镜制作","Storyboard clips","絵コンテ制作","分鏡製作")}</span></button>
      <button className={productionPage==="output"?"active":""} onClick={()=>setProductionPage("output")}><b>5</b><span>{t("视频与成片","Videos & film","映像と完成版","影片與成片")}</span></button>
    </nav>}
    {production&&!(["projects","series","videos","cardsets","settings"] as ProductionPage[]).includes(productionPage)&&<section className="production-full-runner card">
      <div className="production-full-runner-copy">
        <span className="eyebrow">{t("整集全流程","FULL EPISODE PIPELINE","エピソード全工程","整集全流程")}</span>
        <strong>{t("一键跑完当前集全流程","Run the current episode end to end","現在話を全工程で一括制作","一鍵跑完目前集全流程")}</strong>
        <p>{production.auto_prompt_repair?t("按现有设置保存项目、补齐文字卡与分镜；全部提示词通过生成前准确性检查后连续生成视频，并自动合并初版成片。先看初版，只有不满意的镜头才按需启动 AI 质检；批准修复产生新版本后自动重新合并。","Save the project and complete missing cards and storyboards. After every prompt passes the pre-render accuracy check, videos render continuously and the initial cut is assembled automatically. Watch that cut first; start AI QC only for unsatisfactory shots. Approved repairs trigger automatic reassembly.","現在の設定で保存し、文章カードと絵コンテを補完します。全プロンプトの生成前精度検査後に映像を連続生成し、初版を自動結合します。初版を確認し、不満なショットだけAI検査してください。承認した修正後は自動で再結合します。","依目前設定儲存專案、補齊文字卡與分鏡；全部提示詞通過生成前準確性檢查後連續生成影片，並自動合併初版成片。先看初版，只有不滿意的鏡頭才按需啟動 AI 質檢；批准修復產生新版本後自動重新合併。"):t("当前为提示词快速模式：补齐文字卡与分镜后，每段提示词只生成一次并直接连续生成视频，最后自动合并初版；不会运行提示词自动检查或修复。","Prompt fast mode is active: after cards and storyboards are complete, each prompt is generated once, videos render continuously, and the initial cut is assembled automatically. Automatic prompt review and repair are skipped.","プロンプト高速モードです。カードと絵コンテの補完後、各プロンプトを1回だけ生成して映像を連続生成し、初版を自動結合します。プロンプトの自動検査と修正は実行しません。","目前為提示詞快速模式：補齊文字卡與分鏡後，每段提示詞只生成一次並直接連續生成影片，最後自動合併初版；不會執行提示詞自動檢查或修復。")}</p>
      </div>
      <div className="production-full-runner-actions">
        <small>{t("仅处理当前集；自动环境关键帧遵循“设置”中的开关。","Current episode only; automatic environment keyframes follow the Settings toggle.","現在話のみ。背景キーフレームの自動生成は設定の切替に従います。","只處理目前集；自動環境關鍵影格依照「設定」中的開關。")}</small>
        <div className="production-full-runner-buttons"><button className="primary" disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void generateEpisodeFilm({full:true})}>
          {production.task_state==="paused"?<Pause size={18}/>:bulkAction==="full"||automationActive?<LoaderCircle className="spin" size={18}/>:(cardPlanningNeedsRetry||authoredTimingNeedsUpdate)?<RefreshCw size={18}/>:needsEpisodeContinuation?<Play size={18}/>:<Sparkles size={18}/>}<span>{production.task_state==="paused"?t("本集已暂停","Episode paused","この話は一時停止中","本集已暫停"):automationActive?t("后台制作 "+(automation?.completed||0)+"/"+(automation?.total||production.segments.length),"Background production "+(automation?.completed||0)+"/"+(automation?.total||production.segments.length),"バックグラウンド制作 "+(automation?.completed||0)+"/"+(automation?.total||production.segments.length),"背景製作 "+(automation?.completed||0)+"/"+(automation?.total||production.segments.length)):bulkAction==="full"?(needsEpisodeContinuation?t("正在继续本集…","Resuming episode…","この話を再開中…","正在繼續本集…"):t("正在启动全流程…","Starting full run…","全工程を開始中…","正在啟動全流程…")):cardPlanningNeedsRetry?t("重试一键流程","Retry full pipeline","全工程を再試行","重試一鍵流程"):authoredTimingNeedsUpdate?updateTimedStoryboardLabel:needsEpisodeContinuation?t("继续完成本集","Resume episode","この話を続行","繼續完成本集"):t("一键跑完全流程","Run full pipeline","全工程を一括実行","一鍵跑完全流程")}</span>
        </button>{!!production.segments.length&&<button className="regenerate-all" disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void generateEpisodeFilm({full:true,regenerateAll:true})}>
          {bulkAction==="regenerate-all"?<LoaderCircle className="spin" size={17}/>:<RefreshCw size={17}/>}<span>{bulkAction==="regenerate-all"?t("正在重新生成整集…","Regenerating episode…","全編を再生成中…","正在重新生成整集…"):t("重新一键生成","Regenerate all","全編を再生成","重新一鍵生成")}</span>
        </button>}<button className={production.task_state==="paused"?"task-toggle resume":"task-toggle pause"} disabled={taskStateBusy} onClick={()=>void setTaskState(production.task_state==="paused"?"active":"paused")}>
          {production.task_state==="paused"?<Play size={17}/>:<Pause size={17}/>}<span>{taskStateBusy?t("正在停止任务…","Stopping task…","タスクを停止中…","正在停止任務…"):production.task_state==="paused"?(authoredTimingNeedsUpdate?t("解除暂停","Unpause episode","一時停止を解除","解除暫停"):t("恢复并继续","Resume and continue","再開して続行","恢復並繼續")):busy||automationActive?t("立即暂停任务","Pause task now","タスクを今すぐ一時停止","立即暫停任務"):t("暂停本集","Pause episode","この話を一時停止","暫停本集")}</span>
        </button></div>
      </div>
    </section>}
    {cardPlanningNeedsRetry&&!bulkAction&&!automationActive&&!error&&!notice&&<div className="production-alert error"><strong>{t("一键流程尚未启动：文字卡规划需要重试。","The full run has not started: text-card planning must be retried.","全工程はまだ開始されていません。文章カード計画を再試行してください。","一鍵流程尚未啟動：文字卡規劃需要重試。")}</strong> {production.card_planner_warning}</div>}
    {authoredTimingNeedsUpdate&&!bulkAction&&!automationActive&&!error&&!notice&&<div className="production-alert">
      {t(
        "现有分镜沿用了旧的拆分方式，镜头与旁白可能偏离原稿时码。按原时码更新分镜后即可继续生成。",
        "The saved storyboard uses the previous split, which can shift shots and narration away from the screenplay timecodes. Replan with source timing to continue production.",
        "保存済みの絵コンテは旧方式で分割されており、ショットやナレーションが原稿の時刻からずれる場合があります。原稿の時刻で再計画して制作を続けてください。",
        "現有分鏡沿用了舊的拆分方式，鏡頭與旁白可能偏離原稿時碼。依原時碼更新分鏡後即可繼續生成。"
      )}
    </div>}
    {(error||(!automationActive&&notice))&&<div className={error?"production-alert error":"production-alert"}>{error||notice}</div>}
    {busy&&<div className="production-progress"><LoaderCircle className="spin" size={18}/><span>{busy}</span></div>}
    {automationActive&&automation&&automationSnapshot&&<section className={"production-automation-status stage-"+automation.stage}>
      <header><LoaderCircle className="spin" size={21}/><div><span className="eyebrow">{t("后台全流程","BACKGROUND PIPELINE","バックグラウンド工程","背景全流程")}</span><strong>{automationStageTitle}</strong><small>{automationStageHint}</small></div><b>{automationSnapshot.percent}%</b></header>
      <div className="production-automation-meter" aria-label={t("本集整体完成度 "+automationSnapshot.percent+"%","Episode progress "+automationSnapshot.percent+"%","エピソード進捗 "+automationSnapshot.percent+"%","本集整體完成度 "+automationSnapshot.percent+"%")}>
        <i style={{width:automationSnapshot.percent+"%"}}/>
      </div>
      <div className="production-automation-counts">
        <span><b>{automationSnapshot.promptReady}/{automationSnapshot.total}</b>{t("提示词已准备"," prompts ready"," プロンプト準備済み","提示詞已準備")}</span>
        <span><b>{automationSnapshot.rendered}/{automationSnapshot.total}</b>{t("视频已生成"," videos rendered"," 映像生成済み","影片已生成")}</span>
        {!!automationSnapshot.blocked&&<span className="attention"><b>{automationSnapshot.blocked}</b>{t(" 段因技术原因未完成 · 其余继续"," clips unfinished · continuing others"," 件が技術的理由で未完了・残りは続行"," 段因技術原因未完成 · 其餘繼續")}</span>}
        {automationSnapshot.reviewEnabled?<><span><b>{automationSnapshot.accepted}/{automationSnapshot.total}</b>{t("版本已采用"," takes adopted"," テイク採用済み","版本已採用")}</span>{!!automationSnapshot.pendingReview&&<span className="review"><b>{automationSnapshot.pendingReview}</b>{t("正在质检"," in review"," 品質検査中","正在質檢")}</span>}{!!automationSnapshot.rejected&&<span className="attention"><b>{automationSnapshot.rejected}</b>{t("待人工决定"," need a decision"," 件が判断待ち","待人工決定")}</span>}</>:<span className="manual"><b>{automationSnapshot.manualPending}</b>{t("可按需 AI 质检 · 不阻塞生成合片"," optional AI QC · does not block rendering or assembly"," 必要時AI検査・生成と結合を妨げません","可按需 AI 質檢 · 不阻塞生成合片")}</span>}
      </div>
      <div className="production-automation-steps" aria-label={t("当前片段处理阶段","Current clip stage","現在クリップの工程","目前片段處理階段")}>
        <span className={automation.stage==="prompts"?"active":""}>1 · {t("镜头与提示词准确性检查","Shot and prompt accuracy check","ショット・プロンプト精度検査","鏡頭與提示詞準確性檢查")}</span>
        <ChevronRight size={14}/><span className={automation.stage==="videos"?"active":""}>2 · {t("连续视频渲染","Continuous render","映像を連続生成","連續影片渲染")}</span>
        <ChevronRight size={14}/><span className={automation.stage==="merge"?"active":""}>3 · {t("自动合并初版","Automatic initial assembly","初版を自動結合","自動合併初版")}</span>
      </div>
      <footer><span>{t("每 5 秒自动更新；刷新或切换页面不会中断任务。","Updates every 5 seconds; refreshing or changing pages does not stop the job.","5秒ごとに更新します。更新やページ移動で処理は停止しません。","每 5 秒自動更新；重新整理或切換頁面不會中斷任務。")}</span><code title={automation.stage_detail||automation.stage}>{automationStageDetail}</code></footer>
    </section>}
    {automation?.status==="needs_attention"&&<div className="production-alert error production-attention-alert"><span><strong>{t("后台任务需要处理：","Background production needs attention: ","バックグラウンドタスクを確認してください：","背景任務需要處理：")}</strong>{automationAttentionText}</span>{!!automationBlockedRows.length?<button type="button" onClick={openAutomationBlockers}><Check size={16}/>{t("查看并全选未完成分镜 "+automationBlockedRows.length,"Review unfinished clips "+automationBlockedRows.length,"未完了クリップを確認 "+automationBlockedRows.length,"查看並全選未完成分鏡 "+automationBlockedRows.length)}</button>:!!qualityOverrideTargets.length&&<button type="button" onClick={openQualityAttention}><Check size={16}/>{t("查看并全选待处理 "+qualityOverrideTargets.length,"Review & select all "+qualityOverrideTargets.length,"確認して全選択 "+qualityOverrideTargets.length,"查看並全選待處理 "+qualityOverrideTargets.length)}</button>}</div>}

    {productionPage==="projects"&&<section className="production-projects card">
      <div className="section-title production-projects-title"><div><span className="eyebrow">{t("剧集 · 片段","EPISODES · CLIPS","エピソード・クリップ","劇集 · 片段")}</span><h2><FolderOpen size={21}/>{t("剧集 / 片段管理","Episodes & clips","エピソード／クリップ管理","劇集／片段管理")}</h2><p>{t("这里管理每集拆分出的制作片段；整部剧的分集编排与最终合片请到“剧本管理”。普通单镜头工程仍在“镜头工作室 → 已保存项目”。","Manage production parts split from episodes here. Use Script management for the whole story and final assembly. Single-scene projects remain in Scene Studio → Saved projects.","各話から分けた制作パートを管理します。全編の話数構成と結合は「脚本管理」で行います。単一シーンはシーンスタジオの保存済みプロジェクトにあります。","這裡管理每集拆分出的製作片段；整部劇的分集編排與最終合片請到「劇本管理」。普通單鏡頭工程仍在「鏡頭工作室 → 已儲存專案」。")}</p></div><button className="primary" onClick={startNewProduction}><Plus size={18}/>{t("新建剧集 / 片段","New episode / clip part","エピソード／クリップを作成","新建劇集／片段")}</button></div>
      <label className="production-project-search">{t("搜索剧集 / 片段","Search episodes / clips","エピソード／クリップを検索","搜尋劇集／片段")}<span><Search size={16}/><input value={projectQuery} onChange={e=>setProjectQuery(e.target.value)} placeholder={t("输入片名、剧名…","Title or series name…","作品名・シリーズ名…","輸入片名、劇名…")}/></span></label>
      <div className="production-project-grid">{shownItems.map(item=><button className={production?.id===item.id?"production-project-card current":"production-project-card"} key={item.id} onClick={()=>void load(item.id)}><span className="production-project-card-icon"><BookOpen size={20}/></span><span className="production-project-card-copy"><strong>{item.title}</strong><small>{t("第 "+(item.current_episode||1)+" 集","Episode "+(item.current_episode||1),"第"+(item.current_episode||1)+"話","第 "+(item.current_episode||1)+" 集")} · {item.ready_count}/{item.segment_count} {t("段已准备","clips ready","クリップ準備済み","段已準備")}</small><em>{formatProjectDate(item.updated_at,uiLanguage)}</em></span><ChevronRight size={18}/></button>)}</div>
      {!shownItems.length&&<div className="production-project-empty"><Film size={28}/><strong>{t("还没有剧集 / 片段","No episodes or clips yet","エピソード／クリップはまだありません","還沒有劇集／片段")}</strong><span>{t("从一个故事梗概、完整剧本或当前 Studio 项目开始。","Start from a story idea, a full screenplay or the current Studio project.","物語案、完成脚本、または現在のStudioプロジェクトから始められます。","從故事梗概、完整劇本或目前 Studio 專案開始。")}</span></div>}
      <div className="production-project-paging"><span>{filteredItems.length} {t("个项目","projects","件","個專案")}</span><button disabled={projectPage<=0} onClick={()=>setProjectPage(page=>Math.max(0,page-1))}><ChevronLeft size={17}/>{t("上一页","Previous","前へ","上一頁")}</button><b>{projectPage+1}/{projectPages}</b><button disabled={projectPage>=projectPages-1} onClick={()=>setProjectPage(page=>Math.min(projectPages-1,page+1))}>{t("下一页","Next","次へ","下一頁")}<ChevronRight size={17}/></button><button onClick={()=>void refreshList()}><RefreshCw size={17}/>{t("刷新","Refresh","更新","重新整理")}</button></div>
    </section>}

    {productionPage==="series"&&<SeriesWorkspace projects={items} collections={collections} currentProductionId={production?.id} onOpenProduction={load}/>}

    {productionPage==="videos"&&<VideoLibrary onOpenProduction={id=>load(id,"output")}/>}

    {productionPage==="cardsets"&&<section className="production-cardset-manager card">
      <div className="section-title production-projects-title"><div><span className="eyebrow">{t("角色与制作资料库","CHARACTER & PRODUCTION LIBRARY","人物・制作資料庫","角色與製作資料庫")}</span><h2><BookOpen size={21}/>{t("角色资料库","Character library","キャラクター資料庫","角色資料庫")}</h2><p>{t("角色资料库与剧集片段分开保存，可共用角色、服装、道具、环境、声线和风格；同名片段卡优先，声线目标语言跟随当前片段。","This library is separate from episode parts and shares characters, wardrobe, props, environments, voices and styles. Same-name local cards take priority; voice language follows the current part.","資料庫は各話のパートとは別に保存され、人物・衣装・小道具・環境・音声・スタイルを共有できます。同名のローカルカードを優先し、音声言語は現在のパートに合わせます。","角色資料庫與劇集片段分開儲存，可共用角色、服裝、道具、環境、聲線和風格；同名片段卡優先，聲線目標語言跟隨目前片段。")}</p></div><button onClick={()=>void refreshCollections()}><RefreshCw size={17}/>{t("刷新资料库","Refresh library","資料庫を更新","重新整理資料庫")}</button></div>
      <div className="production-cardset-toolbar"><label className="production-project-search">{t("搜索卡组","Search card sets","カードセットを検索","搜尋卡組")}<span><Search size={16}/><input value={cardSetQuery} onChange={e=>setCardSetQuery(e.target.value)} placeholder={t("输入卡组名称…","Card-set name…","カードセット名…","輸入卡組名稱…")}/></span></label><div><strong>{filteredCollections.length}</strong><span>{t("个可复用卡组"," reusable sets"," 件の再利用セット"," 個可重用卡組")}</span></div></div>
      {!production&&<div className="production-cardset-context"><BookOpen size={18}/><span>{t("可以先整理、复制或导出角色资料；要套用到片段，请先从“剧集 / 片段”打开一个片段。","You can organise, duplicate or export character records now. Open a part from Episodes / Clips before applying them.","人物資料は整理・複製・書き出しできます。適用するには「エピソード／クリップ」でパートを開いてください。","可以先整理、複製或匯出角色資料；要套用到片段，請先從「劇集／片段」開啟一個片段。")}</span></div>}
      <div className="production-cardset-grid">{filteredCollections.map(item=>{const detail=cardSetDetails[item.id];const expanded=openCardSetId===item.id;return <article className={expanded?"production-cardset-item expanded":"production-cardset-item"} key={item.id}>
        <header><span className="production-cardset-icon"><BookOpen size={21}/></span><div><strong>{item.name}</strong><small>{item.card_count} {t("张卡","cards","枚のカード","張卡")} · {item.overview_count||0} {t("张总图","overviews","総覧画像","張總圖")} · {formatProjectDate(item.updated_at,uiLanguage)}</small></div><button className="icon" onClick={()=>toggleCardSetDetails(item)} title={t("查看内容","View contents","内容を見る","查看內容")}>{expanded?<ChevronUp size={18}/>:<ChevronDown size={18}/>}</button></header>
        <div className="production-cardset-counts">{CARD_KINDS.map(kind=><span key={kind}><b>{item.counts?.[kind]||0}</b>{cardMeta[kind].title}</span>)}{item.has_series_voice_style&&<span className="voice-style-ready"><Check size={13}/>{t("全剧声线","Series voice style","全編音声スタイル","全劇聲線")}</span>}</div>
        {expanded&&<div className="production-cardset-detail">{detail?CARD_KINDS.map(kind=><div key={kind}><strong>{cardMeta[kind].title}</strong><p>{detail.cards[kind].length?detail.cards[kind].map(card=>card.name).join(" · "):t("无","None","なし","無")}</p></div>):<span>{t("正在读取…","Loading…","読み込み中…","正在讀取…")}</span>}{detail?.series_voice_style&&<details><summary>{t("查看全剧声线设定","View series voice style","全編音声スタイルを見る","查看全劇聲線設定")}</summary><p>{detail.series_voice_style}</p></details>}</div>}
        <footer><button className="primary" onClick={()=>applyManagedCardSet(item,false)}><Plus size={16}/>{production?t("合并到当前片段","Merge into current part","現在のパートに統合","合併到目前片段"):t("打开片段后套用","Open a part to apply","パートを開いて適用","開啟片段後套用")}</button>{production&&<button onClick={()=>applyManagedCardSet(item,true)}><RefreshCw size={16}/>{t("替换当前片段卡","Replace current cards","現在のカードを置換","取代目前片段卡")}</button>}<button onClick={()=>renameManagedCardSet(item)}>{t("重命名","Rename","名前変更","重新命名")}</button><button onClick={()=>duplicateManagedCardSet(item)}>{t("复制","Duplicate","複製","複製")}</button><button onClick={()=>exportManagedCardSet(item)}><Download size={16}/>{t("导出 JSON","Export JSON","JSON書き出し","匯出 JSON")}</button><button className="danger" onClick={()=>deleteManagedCardSet(item)}><Trash2 size={16}/>{t("归档","Archive","アーカイブ","封存")}</button></footer>
      </article>})}</div>
      {!filteredCollections.length&&<div className="production-project-empty"><BookOpen size={28}/><strong>{t("角色资料库还是空的","Character library is empty","キャラクター資料庫は空です","角色資料庫還是空的")}</strong><span>{t("在片段的“卡组与角色”页点击“保存为可复用卡组”，角色资料就会出现在这里。","In a part's Cards & cast page, choose Save reusable set to add records here.","パートの「カードと人物」で「再利用セットとして保存」を押すとここに表示されます。","在片段的「卡組與角色」頁點擊「儲存為可重用卡組」，角色資料就會出現在這裡。")}</span></div>}
    </section>}

    {productionPage==="settings"&&!production&&<section className="production-settings card">
      <div className="section-title"><div><span className="eyebrow">{t("设置","SETTINGS","設定","設定")}</span><h2><Settings2 size={21}/>{t("设置","Settings","設定","設定")}</h2><p>{t("无需先创建项目，即可检查本地生图流程。视频尺寸等项目专属设置在打开项目后显示。","Check local image workflows before creating a project. Project-specific video settings appear after opening a project.","作品を作る前にローカル画像ワークフローを確認できます。映像の設定は作品を開いた後に表示します。","無需先建立專案，即可檢查本地生圖流程。影片尺寸等專案專屬設定在開啟專案後顯示。")}</p></div></div>
      <div className="production-auto-keyframes">
        <div className="production-auto-keyframes-head"><div><strong>{t("打开项目专属设置","Open project settings","作品別設定を開く","開啟專案專屬設定")}</strong><p>{t("画幅、分辨率、质量配方、提示词规则、自动续接、自动关键帧和合片选项属于具体剧集 / 片段。请在这里直接选择一个已有项目。","Aspect ratio, resolution, quality, prompt rules, continuation, keyframes and assembly belong to a specific episode or clip. Select an existing project here.","画面比・解像度・品質・プロンプト・継続・キーフレーム・結合は作品別です。既存作品をここで選択してください。","畫幅、解析度、品質、提示詞、續接、關鍵影格和合片屬於具體劇集／片段。請在這裡選擇現有專案。")}</p></div></div>
        {items.length?<label>{t("选择剧集 / 片段","Choose episode / clip","エピソード／クリップを選択","選擇劇集／片段")}<select value="" onChange={e=>{const id=e.target.value;if(id)void load(id,"settings")}}><option value="">{t("请选择…","Select…","選択…","請選擇…")}</option>{items.map(item=><option value={item.id} key={item.id}>{item.title} · {t("第 "+(item.current_episode||1)+" 集","Episode "+(item.current_episode||1),"第"+(item.current_episode||1)+"話","第 "+(item.current_episode||1)+" 集")}</option>)}</select></label>:<button className="primary" onClick={startNewProduction}><Plus size={17}/>{t("先创建剧集 / 片段","Create an episode / clip first","先にエピソード／クリップを作成","先建立劇集／片段")}</button>}
      </div>
      <label>{t("卡图与手动关键帧生图配方","Card and manual keyframe image recipe","カード・手動キーフレーム画像レシピ","卡圖與手動關鍵影格生圖配方")}<select value={imageModel} onChange={e=>chooseImageModel(e.target.value)}>{!models.includes(imageModel)&&<option value={imageModel}>{imageModel} · {t("当前不可用","unavailable","利用不可","目前不可用")}</option>}{models.map(model=><option key={model} value={model}>{model}</option>)}</select></label>
      <div className="production-actions"><button disabled={!!busy} onClick={()=>void run(t("刷新 ComfyUI 模型","Refresh ComfyUI models","ComfyUIモデルを更新","重新整理 ComfyUI 模型"),async()=>{await refreshImageModels()})}><RefreshCw size={16}/>{t("刷新模型检测","Refresh model check","モデルを再確認","重新整理模型檢查")}</button><button onClick={()=>onStudio("connections")}>{t("打开连接与显存设置","Open connections & GPU","接続・GPU設定を開く","開啟連線與顯示記憶體設定")}</button></div>
      <p className={imageInventory?.inventory_available?"production-alert":"planner-warning"}>{imageInventory?.inventory_available?t("ComfyUI 已连接，模型清单读取成功。","ComfyUI is connected and its model inventory is available.","ComfyUIに接続し、モデル一覧を取得しました。","ComfyUI 已連線，模型清單讀取成功。"):t("ComfyUI 未连接，或模型清单仍在读取。它只影响本地生图，不会锁住剧本、卡库和其他设置。","ComfyUI is disconnected or its inventory is still loading. This only affects local image generation; script, library and other settings remain available.","ComfyUI未接続、またはモデル一覧を読込中です。影響はローカル画像生成だけで、脚本や資料庫などは利用できます。","ComfyUI 未連線，或模型清單仍在讀取。只影響本地生圖，不會鎖住劇本、資料庫和其他設定。")}</p>
      <p>{t("附件 Krea 2 作为可选 8 步无 LoRA 配方；原文件虽写“无 LoRA”，内部实际有三个风格 LoRA。这里保留基础模型、采样器和尺寸输入，去掉风格 LoRA，并补上 SaveImage。不会替换原生图或视频流程。","The supplied Krea 2 canvas is adapted as an optional 8-step no-LoRA recipe. Despite its filename, the file contains three style LoRAs; this recipe omits them and adds SaveImage. Existing image and video recipes remain unchanged.","添付のKrea 2を任意の8ステップ・LoRAなしレシピにしました。元ファイルには実際には3つのLoRAがあるため省き、SaveImageを追加しました。既存のレシピは変更しません。","附件 Krea 2 作為可選 8 步無 LoRA 配方；原檔內其實有三個風格 LoRA。這裡保留基礎模型、取樣器和尺寸輸入，去掉 LoRA 並補上 SaveImage。原流程不變。")}</p>
      {imageInventory?.errors?.map((message:string,index:number)=><p className="planner-warning" key={index}>{message}</p>)}
      {imageInventory?.servers?.map((server:any)=><p key={server.comfy_url}>{server.comfy_url} · Krea 2: {server.models?.includes("krea2_turbo_bf16.safetensors")?t("可用","ready","使用可能","可用"):t("缺少","missing","不足","缺少")}{!server.models?.includes("krea2_turbo_bf16.safetensors")&&" · "+(server.krea_missing||[]).join(", ")}</p>)}
    </section>}
    {productionPage==="script"&&!production&&<section className="production-setup card" id="production-bible">
      <div className="production-page-heading"><span className="eyebrow">{t("新建剧集 · 片段","NEW EPISODE · CLIP PART","新規エピソード・クリップ","新建劇集 · 片段")}</span><h2><BookOpen size={20}/> {t("创建剧集 / 片段","Create episode / clip part","エピソード／クリップを作成","建立劇集／片段")}</h2><p>{t("先建立一个制作片段，再进入资产卡库。完整剧本的多集、多片段顺序到“剧本管理”编排；跨片段共用资料请保存到“角色资料库”。","Create one production part, then add its assets. Arrange a full script's episodes and parts in Script management; save reusable records in Character library.","1つの制作パートを作成して素材を追加します。全編の話数・順序は「脚本管理」で編成し、共有資料は「キャラクター資料庫」に保存します。","先建立一個製作片段，再進入資產卡庫。完整劇本的多集、多片段順序到「劇本管理」編排；跨片段共用資料請存到「角色資料庫」。")}</p></div>
      <div className="production-grid"><label>{t("剧集 / 片段标题","Episode / part title","エピソード／パート名","劇集／片段標題")}<input autoFocus value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})} placeholder={t("例如：星图寻宝队 · 第 1 集（上）","Example: Star Map Seekers · Episode 1A","例：星図探検隊・第1話（前編）","例如：星圖尋寶隊 · 第 1 集（上）")}/><small>{t("灰色文字只是案例，不会作为标题保存。请输入便于在剧本管理中查找的名称。","Grey text is only an example and is never saved. Enter a name that will be easy to find in Script management.","灰色の文字は例であり、タイトルとして保存されません。脚本管理で見つけやすい名前を入力してください。","灰色文字只是案例，不會作為標題儲存。請輸入方便在劇本管理中查找的名稱。")}</small></label>
        <label>{t("项目输出语言","Project output language","プロジェクト出力言語","專案輸出語言")}<select value={draft.language} onChange={e=>setDraft({...draft,language:e.target.value as Production["language"]})}>{LANGUAGE_OPTIONS.map(([code,label])=><option key={code} value={code}>{label}</option>)}</select></label></div>
      <div className="production-grid production-series-fields"><label>{t("剧集数","Episodes","話数","劇集數")}<input type="number" min={1} max={100} value={draft.episode_count} onChange={e=>setDraft({...draft,episode_count:Math.max(1,Math.min(100,Number(e.target.value)||1))})}/></label>
        {renderEpisodeDurationField()}
        <label>{t("视频画幅","Video aspect ratio","映像アスペクト比","影片畫幅")}<select value={draft.video_aspect_ratio} onChange={e=>setDraft({...draft,video_aspect_ratio:e.target.value})}>{PRODUCTION_ASPECT_RATIOS.map(value=><option key={value} value={value}>{value}</option>)}</select><small>{t("创建后与项目设置保持一致；之后在设置页修改也会统一应用到本项目。","Saved to the same project setting used after creation; later changes in Settings apply consistently to this production.","作成後のプロジェクト設定と同じ値を使用し、以後の設定変更もこの作品へ統一して適用します。","建立後與專案設定保持一致；之後在設定頁修改也會統一套用到本專案。")}</small></label></div>
      <label>{t("本剧集 / 片段内容","Episode / part content","エピソード／パート内容","本劇集／片段內容")}<textarea rows={10} maxLength={MAX_PRODUCTION_BRIEF_CHARACTERS} value={draft.brief} onChange={e=>setDraft({...draft,brief:e.target.value})} placeholder={t("示例（仅作输入提示）：\n场景：雨夜的旧车站\n出场：林夏、周宁\n剧情：林夏发现储物柜里的旧录音机……\n对白：林夏：“这不是我父亲的声音。”\n\n也可以直接粘贴小说原文、剧本或分镜稿；输入语言不限。","Example (input guide only):\nSetting: an old station on a rainy night\nCast: Lina, Noah\nStory: Lina finds an old recorder inside a locker…\nDialogue — Lina: “That is not my father's voice.”\n\nYou may also paste prose, a screenplay or a storyboard in any language.","例（入力ガイドのみ）：\n場所：雨の夜の古い駅\n登場人物：リナ、ノア\n物語：リナはロッカーの中で古い録音機を見つける……\n台詞・リナ：「これは父の声じゃない。」\n\n小説本文、脚本、絵コンテをそのまま貼り付けても構いません。入力言語は自由です。","範例（僅作輸入提示）：\n場景：雨夜的舊車站\n出場：林夏、周寧\n劇情：林夏發現置物櫃裡的舊錄音機……\n對白：林夏：「這不是我父親的聲音。」\n\n也可以直接貼上小說原文、劇本或分鏡稿；輸入語言不限。")}/><small>{draft.brief.length.toLocaleString()} / {MAX_PRODUCTION_BRIEF_CHARACTERS.toLocaleString()} {t("字；长内容会按集、按段分批规划，原文不会被截断。","characters. Long material is planned in bounded episode and storyboard batches without truncating the source.","文字。長い内容は話・パート単位で分割処理され、原文は切り捨てられません。","字；長內容會按集、按段分批規劃，原文不會被截斷。")}</small></label>
      <label>{t("视频提示词规则","Video prompt rules","映像プロンプト規則","影片提示詞規則")}<select value={draft.prompt_version==="storyboard_narrative"?"continuity_director":draft.prompt_version} onChange={e=>setDraft({...draft,prompt_version:e.target.value as Production["prompt_version"]})}><option value="classic">{t("原版 H3 · 已加强防重复与风格锁定","Classic H3 · improved cast and style locks","従来版H3・重複と画風を改善","原版 H3 · 已加強防重複與風格鎖定")}</option><option value="continuity_director">{t("导演连续性 · 叙事导演稿","Director continuity · narrative storyboard","監督連続性・絵コンテ叙述","導演連續性 · 敘事導演稿")}</option></select><small>{t("导演版按参考图职责、镜头、对白和稳定性约束组织；原版也已加强角色名单和防重复规则。","Director mode groups picture roles, scene, dialogue and stability rules. Classic mode also has stronger cast and duplicate safeguards.","監督版は参照画像・場面・台詞・安定性を整理。従来版も出演者一覧と重複防止を強化しました。","導演版按參考圖職責、鏡頭、對白和穩定性約束組織；原版也已加強角色名單和防重複規則。")}</small></label>
      <div className="production-grid production-style-grid"><label>{t("视觉风格预设","Visual style preset","ビジュアルスタイル","視覺風格預設")}<select value={draft.visual_style_preset} onChange={e=>setDraft({...draft,visual_style_preset:e.target.value})}>{visualOptions()}</select><small>{visualDescription(draft.visual_style_preset)}</small>{draft.visual_style_preset==="custom"&&<textarea className="production-custom-style" rows={3} value={draft.visual_style_custom} onChange={e=>setDraft({...draft,visual_style_custom:e.target.value})} placeholder={t("输入画风、媒介、色彩、光线、镜头质感和明确禁忌。","Describe medium, palette, lighting, lens texture and explicit exclusions.","画材・色・光・レンズ質感・禁止事項を入力。","輸入畫風、媒介、色彩、光線、鏡頭質感和明確禁忌。")}/>}</label>
        <label>{t("长片叙事风格","Long-form narrative style","長編の語り口","長片敘事風格")}<select value={draft.narrative_style} onChange={e=>setDraft({...draft,narrative_style:e.target.value})}>{narrativeOptions()}</select><small>{narrativeDescription(draft.narrative_style)}</small>{draft.narrative_style==="custom"&&<textarea className="production-custom-style" rows={3} value={draft.narrative_style_custom} onChange={e=>setDraft({...draft,narrative_style_custom:e.target.value})} placeholder={t("输入结构、节奏、叙述视角、时间方式与禁忌。","Describe structure, pacing, viewpoint, time design and exclusions.","構成・テンポ・視点・時間設計・禁止事項を入力。","輸入結構、節奏、敘述視角、時間方式與禁忌。")}/>}</label></div>
      <div className="production-grid"><label>{t("视觉风格圣经","Visual style bible","ビジュアルスタイル設定","視覺風格聖經")}<textarea rows={5} value={draft.style_bible} onChange={e=>setDraft({...draft,style_bible:e.target.value})}/></label>
        <label>{t("角色圣经","Character bible","キャラクター設定","角色聖經")}<textarea rows={5} value={draft.character_bible} onChange={e=>setDraft({...draft,character_bible:e.target.value})} placeholder={t("每个角色的身份、脸、服装、不可改变项","Identity, face, clothing and invariants for each character","各人物の身元、顔、衣装、変更禁止事項","每個角色的身分、臉、服裝、不可改變項")}/></label></div>
      <details className="production-optional"><summary>{t("连续性规则（可选高级项）","Continuity rules · optional","連続性ルール・任意","連續性規則（可選進階項）")}</summary><p>{t("不填写也可以。仅当你有必须跨镜头保持的特殊规则时填写，例如某把钥匙始终由谁持有、人物不能越过哪条轴线、某段必须保持夜景。角色外貌和服装请优先写在对应资产卡。","You may leave this blank. Use it only for special facts that must persist between shots, such as who holds a key, screen-direction limits or a sequence that must remain at night. Put appearance and wardrobe facts in their cards instead.","空欄でも問題ありません。鍵の所持者、画面方向、夜景維持など、ショット間で必ず守る特別な規則だけを書きます。外見や衣装は各カードを優先してください。","可以不填。只在有必須跨鏡頭保持的特殊規則時填寫，例如鑰匙由誰持有、人物不可越過哪條軸線、某段必須維持夜景。角色外貌和服裝請優先寫在對應資產卡。")}</p><textarea rows={4} value={draft.continuity_notes} onChange={e=>setDraft({...draft,continuity_notes:e.target.value})} placeholder={t("可留空：只写跨镜头必须保持的特殊规则","Optional: only special rules that must persist between shots","任意：ショット間で維持する特別ルールのみ","可留空：只寫跨鏡頭必須保持的特殊規則")}/></details>
      <p className="setup-flow"><strong>{t("推荐顺序：","Recommended order:","推奨手順：","建議順序：")}</strong>{t("先创建项目并上传资产卡，让 AI 拆分时就能知道固定角色、服装、道具、环境和声线。","Create the production and add asset cards first, so AI knows the fixed characters, wardrobe, props, environments and voices when planning.","先に制作プロジェクトと素材カードを作成すると、AIは人物・衣装・小道具・環境・声を理解して分割できます。","先建立專案並上傳資產卡，讓 AI 拆分時就能知道固定角色、服裝、道具、環境和聲線。")}</p>
      <div className="production-actions"><button className="primary" disabled={!!busy||!draft.title.trim()||!draft.brief.trim()} onClick={()=>void run(t("创建剧集 / 片段","Create episode / clip part","エピソード／クリップを作成","建立劇集／片段"),async()=>{await create(true)})}><Plus size={18}/> {t("创建片段并配置角色资料","Create part and set up character records","パートを作成して人物資料を設定","建立片段並設定角色資料")}</button>
        <button disabled={!!busy||(!project.story.text.trim()&&project.title==="Untitled film"&&!project.subjects.length)} onClick={importCurrentStudioContent}>{t("从当前镜头带入内容","Import current scene content","現在のシーン内容を取り込む","從目前鏡頭帶入內容")}</button>
        <span className="setup-action-note">{t("标题和内容为必填；其余资料可以创建后再完善。","Title and content are required; everything else can be completed after creation.","タイトルと内容は必須です。その他の資料は作成後に追加できます。","標題和內容為必填；其餘資料可在建立後再完善。")}</span>
        </div>
    </section>}{production&&<>
      <section className="production-bible card" id="production-bible" hidden={productionPage!=="script"}>
        <div className="section-title"><div><span className="eyebrow">{t("制作规则","PRODUCTION BIBLE","制作ルール","製作規則")}</span><h2>{t("全片约束","Film-wide constraints","作品全体の制約","全片約束")}</h2></div>
          <div className="production-title-actions"><button className={production.task_state==="paused"?"primary":""} disabled={taskStateBusy} onClick={()=>void setTaskState(production.task_state==="paused"?"active":"paused")}>{production.task_state==="paused"?<><Play size={17}/>{t("恢复任务","Resume task","タスクを再開","恢復任務")}</>:<><Pause size={17}/>{busy?t("暂停后台队列","Pause background queue","バックグラウンドキューを一時停止","暫停背景佇列"):t("暂停任务","Pause task","一時停止","暫停任務")}</>}</button><button onClick={exportStory}><Download size={17}/>{t("导出整体剧情","Export story","物語を書き出す","匯出整體劇情")}</button><button onClick={exportDialogue}><Download size={17}/>{t("导出对白","Export dialogue","台詞を書き出す","匯出對白")}</button><button onClick={()=>void run(t("保存片段","Save part","パートを保存","儲存片段"),async()=>{await save();setNotice(t("片段已保存。","Part saved.","パートを保存しました。","片段已儲存。"))})}><Save size={17}/> {t("保存片段","Save part","パートを保存","儲存片段")}</button><button className="danger" onClick={()=>void deleteProduction()}><Trash2 size={17}/>{t("删除片段","Delete part","パートを削除","刪除片段")}</button></div></div>
        {production.task_state==="paused"&&<div className="production-paused"><Pause size={18}/><div><strong>{t("项目已暂停后续调度","Production scheduling is paused","制作スケジュールは一時停止中","專案已暫停後續調度")}</strong><span>{t("仍可编辑和导出。新的规划、提示词、关键帧、视频和合片任务暂不提交；当前属于本集的 ComfyUI 渲染会尝试立即停止。","Editing and export remain available. New planning, prompt, keyframe, video and assembly jobs are held; Studio attempts to stop the current owned ComfyUI render immediately.","編集と書き出しは可能です。新しい計画・プロンプト・キーフレーム・映像・結合は保留され、現在この話が所有するComfyUIレンダーは直ちに停止を試みます。","仍可編輯和匯出。新的規劃、提示詞、關鍵影格、影片和合片任務暫不提交；目前屬於本集的 ComfyUI 渲染會嘗試立即停止。")}</span></div></div>}
        <div className="production-grid"><label>{t("片名","Title","作品名","片名")}<input value={production.title} onChange={e=>updateField("title",e.target.value)}/></label>
          <label>{t("项目输出语言","Project output language","プロジェクト出力言語","專案輸出語言")}<select value={production.language} onChange={e=>updateField("language",e.target.value)}>{LANGUAGE_OPTIONS.map(([code,label])=><option key={code} value={code}>{label}</option>)}</select><small>{t("原剧本可用任意语言；本地 LLM 会把分镜、对白和提示词统一输出为这里选择的语言。","The source may use any language. The local LLM writes storyboards, dialogue and prompts in the selected language.","入力言語は自由です。ローカルLLMは絵コンテ・台詞・プロンプトを選択した言語で出力します。","原劇本可用任意語言；本地 LLM 會把分鏡、對白和提示詞統一輸出為這裡選擇的語言。")}</small></label></div>
        <div className="production-grid production-series-fields production-project-fields"><label>{t("剧集数","Episodes","話数","劇集數")}<input type="number" min={1} max={100} value={production.episode_count} onChange={e=>updateField("episode_count",Math.max(1,Math.min(100,Number(e.target.value)||1)))}/></label>
          {renderEpisodeDurationField(true)}
          <label>{t("当前制作集","Current episode","現在の話","目前製作集")}<select value={production.current_episode} onChange={e=>updateField("current_episode",Number(e.target.value))}>{Array.from({length:production.episode_count},(_,i)=><option key={i+1} value={i+1}>{t("第 "+(i+1)+" 集","Episode "+(i+1),"第"+(i+1)+"話","第 "+(i+1)+" 集")}</option>)}</select></label>
          <label>{t("视频画幅","Video aspect ratio","映像アスペクト比","影片畫幅")}<select value={production.video_aspect_ratio||"16:9"} onChange={e=>updateField("video_aspect_ratio",e.target.value)}>{PRODUCTION_ASPECT_RATIOS.map(value=><option key={value} value={value}>{value}</option>)}</select><small>{t("与设置页使用同一个项目值；修改后保存即可统一应用到后续新建或重建的视频。","Uses the same project value as Settings. Save after changing it to apply the ratio to videos created or rebuilt from now on.","設定ページと同じ作品値です。変更後に保存すると、今後の新規・再生成映像へ統一適用されます。","與設定頁使用同一個專案值；修改後儲存即可統一套用到後續新建或重建的影片。")}</small></label></div>
        <label>{t("故事原文 / 剧本","Source story / screenplay","原作ストーリー / 脚本","故事原文 / 劇本")}<textarea rows={7} maxLength={MAX_PRODUCTION_BRIEF_CHARACTERS} value={production.brief} onChange={e=>updateField("brief",e.target.value)}/><small>{production.brief.length.toLocaleString()} / {MAX_PRODUCTION_BRIEF_CHARACTERS.toLocaleString()} {t("字；长内容会保留完整原文，并按集、按段分批交给本地 AI。","characters. Long source text is preserved and sent to the local AI in bounded episode and storyboard batches.","文字。長い原文も保持され、話・パート単位でローカルAIに送られます。","字；長內容會保留完整原文，並按集、按段分批交給本地 AI。")}</small></label>
        <div className="production-grid production-style-grid"><label>{t("视觉风格预设","Visual style preset","ビジュアルスタイル","視覺風格預設")}<select value={production.visual_style_preset} onChange={e=>updateField("visual_style_preset",e.target.value)}>{visualOptions()}</select><small>{visualDescription(production.visual_style_preset)}</small>{production.visual_style_preset==="custom"&&<textarea className="production-custom-style" rows={3} value={production.visual_style_custom} onChange={e=>updateField("visual_style_custom",e.target.value)} placeholder={t("输入画风、媒介、色彩、光线、镜头质感和明确禁忌。","Describe medium, palette, lighting, lens texture and explicit exclusions.","画材・色・光・レンズ質感・禁止事項を入力。","輸入畫風、媒介、色彩、光線、鏡頭質感和明確禁忌。")}/>}</label>
          <label>{t("长片叙事风格","Long-form narrative style","長編の語り口","長片敘事風格")}<select value={production.narrative_style} onChange={e=>updateField("narrative_style",e.target.value)}>{narrativeOptions()}</select><small>{narrativeDescription(production.narrative_style)}</small>{production.narrative_style==="custom"&&<textarea className="production-custom-style" rows={3} value={production.narrative_style_custom} onChange={e=>updateField("narrative_style_custom",e.target.value)} placeholder={t("输入结构、节奏、叙述视角、时间方式与禁忌。","Describe structure, pacing, viewpoint, time design and exclusions.","構成・テンポ・視点・時間設計・禁止事項を入力。","輸入結構、節奏、敘述視角、時間方式與禁忌。")}/>}</label></div>
        <label>{t("叙事节奏补充","Narrative direction notes","語り口の補足","敘事節奏補充")}<textarea rows={3} value={production.narrative_notes} onChange={e=>updateField("narrative_notes",e.target.value)} placeholder={t("例如：前两集慢热建立人物，第 3 集开始加快冲突；每集结尾保留悬念。","Example: establish characters slowly for two episodes, accelerate conflict in episode 3, and end each episode on a hook.","例：最初の2話は人物を丁寧に描き、第3話から対立を加速。各話末にフックを残す。","例如：前兩集慢熱建立人物，第 3 集開始加快衝突；每集結尾保留懸念。")}/></label>
        <div className="production-grid"><label>{t("视觉风格详细设定","Detailed visual style notes","ビジュアル詳細設定","視覺風格詳細設定")}<textarea rows={4} value={production.style_bible} onChange={e=>updateField("style_bible",e.target.value)}/></label>
          <label>{t("角色圣经","Character bible","キャラクター設定","角色聖經")}<textarea rows={4} value={production.character_bible} onChange={e=>updateField("character_bible",e.target.value)}/></label></div>
        <details className="production-optional"><summary>{t("连续性规则（可选高级项）","Continuity rules · optional","連続性ルール・任意","連續性規則（可選進階項）")}</summary><p>{t("可以不填。这里只放跨镜头必须保持、但无法归入角色卡、服装卡、道具卡或环境卡的特殊约束。","This may be left blank. Use it only for cross-shot constraints that do not belong in a character, wardrobe, prop or environment card.","空欄でも問題ありません。人物・衣装・小道具・環境カードに入らない、ショット間の特別な制約だけを書きます。","可以不填。這裡只放跨鏡頭必須保持、但無法歸入角色卡、服裝卡、道具卡或環境卡的特殊約束。")}</p><textarea rows={3} value={production.continuity_notes} onChange={e=>updateField("continuity_notes",e.target.value)} placeholder={t("可留空","Optional","任意","可留空")}/></details>
        <div className="production-actions production-section-next"><button onClick={()=>void run(t("保存剧本设定","Save script settings","脚本設定を保存","儲存劇本設定"),async()=>{await save();setNotice(t("剧本设定已保存。","Script settings saved.","脚本設定を保存しました。","劇本設定已儲存。"))})}><Save size={17}/>{t("保存剧本","Save script","脚本を保存","儲存劇本")}</button><button className="primary" onClick={()=>setProductionPage("assets")}><span>{t("下一步：配置资产卡","Next: configure cards","次へ：素材カード","下一步：設定資產卡")}</span><ChevronRight size={17}/></button></div>
        {production.planner_warning&&<p className="planner-warning">{production.planner_warning}</p>}
      </section>
      <section className="production-cards card" id="production-card-library" hidden={productionPage!=="assets"}>
        <div className="section-title"><div><span className="eyebrow">{t("项目专属参考资料库","PROJECT-SCOPED REFERENCE LIBRARY","作品専用参照資料庫","專案專屬參考資料庫")}</span><h2>{t("本项目专属资产卡库","This production's asset library","この制作専用の素材カード","本專案專屬資產卡庫")}</h2></div>
          <div className="production-actions"><button className="primary" disabled={production.task_state==="paused"} onClick={()=>void planCards()}><Sparkles size={17}/>{t("AI 自动补全文字卡","AI complete text cards","AIで文章カードを補完","AI 自動補全文字卡")}</button><button disabled={production.task_state==="paused"||!!busy||!models.includes(imageModel)} onClick={()=>void planCardsAndImages()}><Sparkles size={17}/>{t("从剧情建卡并补图","Plan cards and images","物語からカードと画像を生成","從劇情建卡並補圖")}</button><button disabled={production.task_state==="paused"||!!busy||!models.includes(imageModel)} onClick={()=>void generateMissingCardImages()}><ImagePlus size={17}/>{t("批量生成缺图卡","Generate missing card images","不足カード画像を一括生成","批量生成缺圖卡")}</button><button onClick={()=>void run(t("保存资产卡","Save asset cards","素材カードを保存","儲存資產卡"),async()=>{await save();setNotice(t("资产卡已保存；相关旧分镜会自动标记为需重建。","Asset cards saved. Affected older clips are marked stale automatically.","素材カードを保存しました。影響する既存クリップは自動的に再構築対象になります。","資產卡已儲存；相關舊分鏡會自動標記為需重建。"))})}><Save size={17}/> {t("保存卡库","Save library","カード庫を保存","儲存卡庫")}</button></div></div>
        {production.card_planner_warning&&<p className="planner-warning">{production.card_planner_warning}</p>}
        <p className="card-strategy">{t("每段由本地 LLM 按剧情只选本镜头实际出现的卡。角色独立图优先；角色、服装、道具、环境的图片合计超过 9 张，或所选卡缺少独立图时，才启用总图。角色必须压缩时会从本镜头选中的角色图自动生成专属编号拼图，不再直接套用可能含有额外人物的全员总图。声线走独立音频位，风格图只作分析上下文。","The local LLM selects only cards actually present in each clip. Individual character images have priority. An overview is used only when the selected character, wardrobe, prop and environment images exceed nine slots or a selected card lacks its own image. If the cast must be compressed, Studio builds a numbered clip-specific sheet from the selected characters instead of reusing a full-cast sheet that may contain extras. Voices use separate audio slots and style images remain analysis context.","ローカルLLMは各クリップに実際に登場するカードだけを選びます。人物の個別画像を優先し、選択した人物・衣装・小道具・環境が合計9枚を超える場合、または個別画像がない場合のみ総覧画像を使います。人物を圧縮する必要がある場合は、全員画像を流用せず、そのクリップで選んだ人物だけの番号付き画像を自動作成します。音声は別枠、スタイル画像は分析用です。","每段由本地 LLM 按劇情只選本鏡頭實際出現的卡。角色獨立圖優先；角色、服裝、道具、環境的圖片合計超過 9 張，或所選卡缺少獨立圖時，才啟用總圖。角色必須壓縮時會從本鏡頭選中的角色圖自動生成專屬編號拼圖，不再直接套用可能含有額外人物的全員總圖。聲線走獨立音訊位，風格圖只作分析上下文。")}</p>
        <div className="card-collection-bar"><label>{t("当前卡组分类名","Current card-set name","現在のカードセット名","目前卡組分類名")}<input value={production.card_collection_name} onChange={e=>updateField("card_collection_name",e.target.value)} placeholder={t("例如：图书馆篇主角组","e.g. Library arc main cast","例：図書館編メインキャスト","例如：圖書館篇主角組")}/></label>
          <button onClick={()=>void saveCollection()}><Save size={16}/>{production.card_collection_id?t("同步到共享卡组","Sync shared card set","共有カードを同期","同步到共享卡組"):t("保存为可复用卡组","Save reusable set","再利用セットとして保存","儲存為可重用卡組")}</button>
          <button className="current-episode-cardset" onClick={saveCurrentEpisodeCollection}><Plus size={16}/>{t("当前集另存卡组","Save current episode only","現在話だけ別名保存","目前集另存卡組")}</button>
          <label>{t("载入其他卡组","Load another set","別セットを読込","載入其他卡組")}<select value={selectedCollection} onChange={e=>setSelectedCollection(e.target.value)}><option value="">{t("请选择命名卡组","Choose a named set","名前付きセットを選択","請選擇命名卡組")}</option>{collections.map(x=><option key={x.id} value={x.id}>{x.name} · {x.card_count}{x.overview_count?" + "+x.overview_count+" "+t("张总图","overviews","総覧","張總圖"):""}</option>)}</select></label>
          <div className="card-collection-load-actions"><button disabled={!selectedCollection} onClick={()=>setSelectedCollection("")}><X size={15}/>{t("清除选择","Clear selection","選択解除","清除選擇")}</button><button disabled={!selectedCollection} onClick={()=>applyCollection(false)}>{t("合并载入","Merge into project","統合して読込","合併載入")}</button><button className="primary" disabled={!selectedCollection} onClick={()=>applyCollection(true)}><RefreshCw size={15}/>{t("替换载入","Replace project cards","置換して読込","取代載入")}</button></div>
          <button className="card-library-clear" disabled={!Object.values(production.cards).some(rows=>rows.length)&&!Object.values(production.overview_asset_ids).some(Boolean)&&!production.series_voice_style.trim()} onClick={clearProjectCards}><Trash2 size={15}/>{t("清空本项目卡","Clear project cards","作品カードを空にする","清空本專案卡")}</button></div>
        <p className="card-strategy">{t("项目卡与共享卡组是两份数据：“同步到共享卡组”会累积保留此前各集资料；“当前集另存卡组”会建立独立新卡组，只收录当前集实际引用的卡、本集角色和关联声线，不带旧集历史。系列页绑定卡组不会自动覆盖各项目。","Project cards and shared cards are separate. Sync shared card set cumulatively preserves earlier episodes. Save current episode only creates an independent set containing this episode's used cards, cast and linked voices without earlier history. Linking a set to a series never overwrites projects.","作品内カードと共有カードは別です。「共有カードを同期」は以前の話を累積保持します。「現在話だけ別名保存」は、この話で使うカード、登場人物、関連音声だけの独立セットを作成し、過去話の履歴を含めません。シリーズへの関連付けで作品は上書きされません。","專案卡與共享卡組是兩份資料：「同步到共享卡組」會累積保留此前各集資料；「目前集另存卡組」會建立獨立新卡組，只收錄目前集實際引用的卡、本集角色和關聯聲線，不帶舊集歷史。")}</p>
        {production.card_collection_id&&collections.find(item=>item.id===production.card_collection_id)&&<p className="production-card-sync-status"><BookOpen size={16}/>{t("本项目 "+Object.values(production.cards).reduce((sum,rows)=>sum+rows.length,0)+" 张卡 · 共享卡组 "+collections.find(item=>item.id===production.card_collection_id)!.card_count+" 张卡。数量不同可能正常；新增内容要点上方“同步到共享卡组”。","This project has "+Object.values(production.cards).reduce((sum,rows)=>sum+rows.length,0)+" cards; the shared set has "+collections.find(item=>item.id===production.card_collection_id)!.card_count+". Different counts can be normal; use Sync shared card set to share additions.","この作品のカード "+Object.values(production.cards).reduce((sum,rows)=>sum+rows.length,0)+" 枚・共有セット "+collections.find(item=>item.id===production.card_collection_id)!.card_count+" 枚。追加を共有するには上の同期ボタンを押してください。","本專案 "+Object.values(production.cards).reduce((sum,rows)=>sum+rows.length,0)+" 張卡 · 共享卡組 "+collections.find(item=>item.id===production.card_collection_id)!.card_count+" 張卡。新增內容請點上方同步。")}</p>}
        <div className="production-card-tabs">{CARD_KINDS.map(kind=><button key={kind} className={cardKind===kind?"active":""} onClick={()=>{setCardKind(kind);setOpenCardId(null)}}>
          {cardMeta[kind].title}<span>{production.cards[kind].length}</span></button>)}</div>
        <div className="production-card-kind-head"><div><h3>{cardMeta[cardKind].title}</h3><p>{cardMeta[cardKind].hint}</p></div>
          <button className="primary" onClick={()=>addCard(cardKind)}><Plus size={17}/> {t("新建","New","新規")} {cardMeta[cardKind].title}</button></div>
        {cardKind==="voices"&&<><div className="production-series-voice-style"><div><span className="eyebrow">{t("全剧声线风格","SERIES VOICE STYLE","シリーズ音声スタイル","全劇聲線風格")}</span><h3>{t("全剧声线风格","Series voice style","シリーズ音声スタイル","全劇聲線風格")}</h3><p>{t("写所有角色共用的语言、表演、录音质感和禁忌。本段只要有对白就会使用；英文内容会原文锁定，非英文会转成 H3 所需的英文。","Define the shared language, acting, recording treatment and exclusions. It is used whenever a clip has dialogue. English text is preserved verbatim; other languages are converted to H3-ready English.","全人物共通の言語・演技・録音質感・禁止事項を記入します。台詞のあるクリップで使用され、英語は原文固定、その他の言語はH3用英語に変換されます。","填寫所有角色共用的語言、表演、錄音質感和禁忌。有對白的片段都會使用；英文原文鎖定，其他語言轉為 H3 所需英文。")}</p></div><textarea rows={9} value={production.series_voice_style||""} onChange={e=>updateField("series_voice_style",e.target.value)} placeholder={t("例如：Neutral American English；动画表演自然有层次；清晰近讲棚录；禁止幼儿化、广告腔、机器人感……","Example: Neutral American English; expressive but grounded animation acting; clean close studio dialogue; no babyish, commercial or robotic delivery...","例：ニュートラルな米国英語、自然で表情豊かなアニメ演技、明瞭な近接スタジオ収録、幼児的・広告的・機械的な話し方は禁止…","例如：Neutral American English；動畫表演自然有層次；清晰近講棚錄；禁止幼兒化、廣告腔、機器人感……")}/></div>{production.cards.voices.length>0&&production.cards.voices.every(card=>!card.asset_ids.length)&&<p className="production-voice-consistency-warning"><b>{t("当前全部声线都是文字卡","All current voices are text-only","現在の音声はすべて文章カードのみです","目前全部聲線都是文字卡")}</b><span>{t("系统会锁定 Voice ID、声线文字、节奏及当前说话角色的专属规则，但模型仍可能在不同片段重新猜测音色。若要明显提高前后片段一致性，请给每个主要角色上传一段 2–15 秒、无音乐无混响的单人干声；音频会作为第一声线权威，文字继续补充表演要求。","Studio locks the Voice ID, written direction, pacing and the current speaker's specific rules, but the model may still reinterpret timbre between clips. For stronger continuity, upload 2–15 seconds of clean solo speech per main character, without music or reverb. Audio becomes the primary voice authority and text continues to guide acting.","Voice ID、文章指示、テンポ、現在の話者専用ルールは固定されますが、モデルがクリップごとに声色を再解釈する場合があります。主要人物ごとに音楽・残響のない2～15秒の単独ドライ音声を追加すると一貫性が大幅に向上します。音声を最優先にし、文章は演技指示として使います。","系統會鎖定 Voice ID、聲線文字、節奏及目前說話角色的專屬規則，但模型仍可能在不同片段重新猜測音色。若要明顯提高前後片段一致性，請為每個主要角色上傳 2–15 秒、無音樂無混響的單人乾聲；音訊作為第一聲線權威，文字繼續補充表演要求。")}</span></p>}</>}
        {overviewKind&&<div className="production-overview-card">
          <div className="production-overview-copy"><span>{t("智能兜底","Smart fallback","スマート補助","智慧兜底")}</span><strong>{cardMeta[overviewKind].title} · {t("总图","Overview","総覧画像","總圖")}</strong>
            <p>{t("建议使用带清晰分区、名称标注且不重复的总览拼图。它不会一直占位，只在独立参考不足或 9 图额度紧张时自动调用。","Use a clearly divided, labelled overview without duplicates. It only occupies a slot when individual references are incomplete or the nine-image budget is tight.","明確に区切り、名前を付けた重複のない総覧画像がおすすめです。個別参照が不足する時や9枚枠が厳しい時だけ自動使用します。","建議使用帶清晰分區、名稱標註且不重複的總覽拼圖。它不會一直佔位，只在獨立參考不足或 9 圖額度緊張時自動調用。")}</p></div>
          <div className="production-overview-media">{production.overview_asset_ids?.[overviewKind]?<div className="production-overview-image"><img src={"/api/assets/"+production.overview_asset_ids[overviewKind]+"/thumbnail"} alt={cardMeta[overviewKind].title+" overview"}/><button className="icon" onClick={()=>unlinkOverviewAsset(overviewKind)} title={t("移除总图","Remove overview","総覧画像を外す","移除總圖")}><X size={15}/></button></div>:<div className="production-overview-empty"><ImagePlus size={22}/><small>{t("尚未上传","Not uploaded","未設定","尚未上傳")}</small></div>}
            <label className="production-upload-button"><Upload size={16}/>{production.overview_asset_ids?.[overviewKind]?t("替换总图","Replace overview","総覧画像を交換","替換總圖"):t("上传总图","Upload overview","総覧画像を追加","上傳總圖")}<input type="file" hidden accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" onChange={e=>{const file=e.target.files?.[0];if(file)void uploadOverviewAsset(overviewKind,file);e.currentTarget.value=""}}/></label></div>
        </div>}
        {!production.cards[cardKind].length&&<div className="production-empty-cards">{t("这里还没有卡片。可点“AI 自动补全文字卡”；直接规划剧集或分镜时，系统也会先自动分析。之后再按需补图或声音。","No cards yet. Choose “AI complete text cards”, or start AI episode/clip planning and the analysis will run automatically. Add images or voices later as needed.","カードはまだありません。「AIで文章カードを補完」を押すか、AIエピソード／クリップ計画を始めると自動分析されます。画像や音声は後から追加できます。","這裡還沒有卡片。可點「AI 自動補全文字卡」；直接規劃劇集或分鏡時，系統也會先自動分析。之後再按需補圖或聲音。")}</div>}
        <div className="production-card-editor-grid">{production.cards[cardKind].map(card=><article className={"production-asset-card "+(openCardId===card.id?"expanded":"collapsed")} key={card.id}>
          <header><input value={card.name} onChange={e=>updateCard(cardKind,card.id,"name",e.target.value)} placeholder={t("卡片名称","Card name","カード名","卡片名稱")}/>
            <span className="production-card-summary">{card.asset_ids.length} {t("个参考文件","reference files","個の参照ファイル","個參考檔案")}</span>
            <label className="production-inline-lock"><input type="checkbox" checked={card.locked} onChange={e=>updateCard(cardKind,card.id,"locked",e.target.checked)}/>{t("锁定","Lock","固定","鎖定")}</label>
            <button className="icon" onClick={()=>setOpenCardId(openCardId===card.id?null:card.id)} title={openCardId===card.id?t("收起卡片","Collapse card","カードを閉じる","收起卡片"):t("编辑卡片","Edit card","カードを編集","編輯卡片")}>{openCardId===card.id?<ChevronUp size={17}/>:<ChevronDown size={17}/>}</button>
            <button className="icon danger" onClick={()=>removeCard(cardKind,card.id)} title={t("删除卡片","Delete card","カードを削除","刪除卡片")}><Trash2 size={16}/></button></header>
          <div className="production-card-body">
          <label>{cardKind==="styles"?t("风格文字设定","Style text","スタイル文章設定","風格文字設定"):cardKind==="voices"?t("角色声线原文","Character voice direction","人物別音声指示","角色聲線原文"):t("稳定特征 / 描述","Stable traits / description","固定特徴 / 說明","穩定特徵 / 描述")}<textarea rows={cardKind==="voices"?7:3} value={card.description} onChange={e=>updateCard(cardKind,card.id,"description",e.target.value)}
            placeholder={cardKind==="voices"?t("完整写入年龄感、音高、音色、口吻、情绪变化、节奏、与其他角色的区分及禁止项。文字可以单独使用；若追求跨片段稳定，建议再上传 2–15 秒干声。","Write the complete age impression, pitch, timbre, manner, emotional range, rhythm, contrast with other voices and exclusions. Text works alone; for cross-clip stability, also add 2–15 seconds of clean voice audio.","年齢感、音高、声色、口調、感情幅、リズム、他人物との差、禁止事項を記入します。文章だけでも使えますが、クリップ間の安定には2～15秒のドライ音声も推奨します。","完整填寫年齡感、音高、音色、口吻、情緒變化、節奏、與其他角色的區分及禁止項。文字可單獨使用；若追求跨片段穩定，建議再上傳 2–15 秒乾聲。"):cardKind==="styles"?t("例如：二维日系动画，柔和低饱和，细线条，电影光影；禁止 3D 塑料感","Example: 2D anime, soft low saturation, fine lines, cinematic light; no plastic 3D look","例：2Dアニメ、柔らかな低彩度、細い線、映画的照明。3Dのプラスチック感は禁止","例如：二維日系動畫，柔和低飽和，細線條，電影光影；禁止 3D 塑膠感"):t("只写必须保持一致、能从画面判断的特征","Only describe visible traits that must remain consistent","画面で判断でき、必ず維持すべき特徴だけを記述","只寫必須保持一致、能從畫面判斷的特徵")}/></label>
          {cardKind==="styles"&&!!card.image_analysis&&<div className="production-style-analysis"><strong><Sparkles size={15}/>{t("风格图分析（最高优先）","Style-image analysis · highest priority","スタイル画像分析・最優先","風格圖分析（最高優先）")}</strong><p>{card.image_analysis}</p></div>}
          {(["characters","wardrobe","props","environments"] as CardKind[]).includes(cardKind)&&<label>{t("仅用于生图的要求（可选）","Image-generation direction (optional)","画像生成専用の指示（任意）","僅用於生圖的要求（可選）")}<textarea rows={2} value={card.image_generation_prompt||""} onChange={e=>updateCard(cardKind,card.id,"image_generation_prompt",e.target.value)} placeholder={t("例如：全身正面，纯色背景，不要文字；修改后点“再生成一张”","For example: full body, front view, plain background, no text. Edit and regenerate.","例：全身正面、無地の背景、文字なし。編集後に再生成。","例如：全身正面、純色背景、不要文字；修改後再生成一張")}/><small>{t("只影响下次卡图生成，不改角色身份或已上传参考图。","Only affects the next generated card image, not the card identity or existing references.","次のカード画像生成だけに適用し、人物設定や既存の参照画像は変えません。","只影響下次卡圖生成，不修改角色身份或已有參考圖。")}</small></label>}
          {(cardKind==="wardrobe"||cardKind==="props")&&<label>{t("归属角色","Owner character","所有キャラクター","歸屬角色")}<select value={card.owner_card_id||""} onChange={e=>updateCard(cardKind,card.id,"owner_card_id",e.target.value||null)}>
            <option value="">{t("无固定归属 / 公共","No fixed owner / shared","固定所有者なし / 共用","無固定歸屬 / 公共")}</option>{production.cards.characters.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
          {cardKind==="voices"&&<>
            <label>{t("绑定角色","Bind character","人物に紐付け","綁定角色")}<select value={card.character_card_id||""} onChange={e=>updateCard(cardKind,card.id,"character_card_id",e.target.value||null)}>
              <option value="">{t("请选择角色","Choose a character","人物を選択","請選擇角色")}</option>{production.cards.characters.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <div className="production-card-fields"><label>{t("声线 ID","Voice ID","ボイスID","聲線 ID")}<input value={card.voice_id} onChange={e=>updateCard(cardKind,card.id,"voice_id",e.target.value)} placeholder={t("例如 MIMI_V1","e.g. MIMI_V1","例：MIMI_V1","例如 MIMI_V1")}/></label>
              <label>{t("目标语言","Target language","対象言語","目標語言")}<select value={production.language} disabled>{LANGUAGE_OPTIONS.map(([code,label])=><option key={code} value={code}>{label}</option>)}</select><small>{t("自动跟随项目输出语言；音色、节奏和表演设定保持不变。","Follows the project output language automatically; vocal identity, rhythm and acting remain unchanged.","プロジェクト出力言語に自動追従し、声質・リズム・演技設定は維持します。","自動跟隨專案輸出語言；音色、節奏和表演設定保持不變。")}</small></label>
              <label>{t("语速 / 节奏","Pace / rhythm","速度 / リズム","語速 / 節奏")}<input value={card.pace} onChange={e=>updateCard(cardKind,card.id,"pace",e.target.value)} placeholder={t("自然、偏慢、句尾短停顿","Natural, slightly slow, brief pauses at sentence ends","自然、やや遅め、文末に短い間","自然、偏慢、句尾短停頓")}/></label></div></>}
          <label>{t("连续性备注","Continuity notes","連続性メモ","連續性備註")}<textarea rows={2} value={card.notes} onChange={e=>updateCard(cardKind,card.id,"notes",e.target.value)} placeholder={t("不可替换项、使用限制或镜头间连续性","Non-replaceable traits, usage limits or continuity between shots","変更不可事項、使用制限、ショット間の連続性","不可替換項、使用限制或鏡頭間連續性")}/></label>
          {!!card.asset_ids.length&&<div className={cardKind==="voices"?"production-voice-assets":"production-card-assets"}>{card.asset_ids.map((assetId,index)=>
            cardKind==="voices"?<div className="production-voice-asset" key={assetId}><audio controls preload="metadata" src={"/api/assets/"+assetId+"/file"}/><button className="icon" onClick={()=>unlinkCardAsset(cardKind,card.id,assetId)}><X size={15}/></button></div>:
            <div className="production-card-image" key={assetId}><img src={"/api/assets/"+assetId+"/thumbnail"} alt={card.name+" 参考图 "+(index+1)}/><button className="icon" onClick={()=>unlinkCardAsset(cardKind,card.id,assetId)}><X size={14}/></button></div>)}</div>}
          <footer><label className="production-upload-button"><Upload size={16}/>{cardMeta[cardKind].upload}<input type="file" hidden
            accept={cardKind==="voices"?"audio/wav,audio/mpeg,audio/mp4,audio/flac,audio/ogg,.wav,.mp3,.m4a,.flac,.ogg":"image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp"}
            onChange={e=>{const file=e.target.files?.[0];if(file)void uploadCardAsset(cardKind,card,file);e.currentTarget.value=""}}/></label>
            {(["characters","wardrobe","props","environments"] as CardKind[]).includes(cardKind)&&<button disabled={!!busy||production.task_state==="paused"||!models.includes(imageModel)||card.asset_ids.length>=24} onClick={()=>void generateCardImage(cardKind,card)}><ImagePlus size={16}/>{card.asset_ids.length?t("再生成一张","Generate another","別の画像を生成","再生成一張"):t("本地生成参考图","Generate image locally","ローカルで画像生成","本地生成參考圖")}</button>}
            <span>{cardKind==="voices"?(!card.asset_ids.length?t("未上传音频：使用文字声线卡","No audio: using text voice card","音声なし：文章カードを使用","未上傳音訊：使用文字聲線卡"):t("已上传干声：音频主导，文字补充","Voice audio leads; text supplements","音声を最優先・文章で補足","已上傳乾聲：音訊主導，文字補充")):card.asset_ids.length+" "+t("个参考文件","reference files","個の参照ファイル","個參考檔案")}</span></footer>
          </div>
        </article>)}</div>
        <div className="production-actions production-section-next"><button onClick={()=>void run(t("保存资产卡","Save asset cards","素材カードを保存","儲存資產卡"),async()=>{await save();setNotice(t("资产卡已保存。","Asset library saved.","素材カードを保存しました。","資產卡已儲存。"))})}><Save size={17}/>{t("保存卡库","Save library","カード庫を保存","儲存卡庫")}</button><button className="primary" onClick={()=>setProductionPage("episodes")}>{t("下一步：规划剧集","Next: plan episodes","次へ：エピソード計画","下一步：規劃劇集")}<ChevronRight size={17}/></button></div>
      </section>
      <section className="production-episodes card" id="production-episodes" hidden={productionPage!=="episodes"}>
        <div className="section-title"><div><span className="eyebrow">{t("系列与剧集规划","SERIES & EPISODE MAP","シリーズ・エピソード構成","系列與劇集規劃")}</span><h2>{t("剧集规划与每集角色表","Episode plan & cast continuity","エピソード計画と登場人物","劇集規劃與每集角色表")}</h2>
          <p>{t("先规划整季，再选择当前集细分镜头。系统按约 10 秒估算段数，再让每段根据剧情在 5–15 秒内变化，并对齐本集目标总时长。","Plan the season first, then select an episode for clip planning. The system estimates count at roughly 10s per clip, lets each story beat vary within 5–15s, and aligns their sum to the episode target.","先に全話を計画し、対象話をクリップ化します。約10秒を基準に本数を見積もり、物語に応じて各クリップを5〜15秒で変化させ、合計を話の目標尺に合わせます。","先規劃整季，再選擇目前集細分鏡頭。系統按約 10 秒估算段數，再讓每段根據劇情在 5–15 秒內變化，並對齊本集目標總時長。")}</p></div>
          <div className="production-actions"><button className="primary" disabled={production.task_state==="paused"} onClick={()=>void planEpisodes(true)}><Sparkles size={17}/>{t("AI 规划全部剧集","AI plan all episodes","AIで全話を計画","AI 規劃全部劇集")}</button><button disabled={production.task_state==="paused"} onClick={()=>void planEpisodes(false)}>{t("不用 AI 先划分","Split without AI","AIなしで分割","不用 AI 先劃分")}</button></div></div>
        {production.episode_planner_warning&&<p className="planner-warning">{production.episode_planner_warning}</p>}
        {!production.episodes.length?<div className="production-episode-empty">{t("还没有剧集表。设置剧集数和单集时长后，点击“AI 规划全部剧集”。","No episode map yet. Set episode count and target length, then choose “AI plan all episodes”.","エピソード表はまだありません。話数と目標時間を設定して「AIで全話を計画」を押してください。","還沒有劇集表。設定劇集數和單集時長後，點擊「AI 規劃全部劇集」。")}</div>:<>
        <div className="episode-flow-guide" aria-label={t("从剧集规划进入分镜制作","Episode-to-storyboard flow","エピソードから絵コンテへの流れ","從劇集規劃進入分鏡製作")}><div className="episode-flow-copy"><span className="done"><Check size={15}/>{t("剧集规划已完成","Episode plan ready","エピソード計画完了","劇集規劃已完成")}</span><ChevronRight size={17}/><strong>{t("生成当前集分镜","Create the current episode storyboard","現在話の絵コンテを作成","生成目前集分鏡")}</strong><ChevronRight size={17}/><span>{t("自动进入第 4 步","Open Step 4 automatically","自動でステップ4へ","自動進入第 4 步")}</span></div>{currentEpisodeForPlan&&<button className="primary episode-flow-cta" disabled={production.task_state==="paused"||!!busy} onClick={()=>void planEpisodeClips(currentEpisodeForPlan)}>{busy?<LoaderCircle className="spin" size={18}/>:<Clapperboard size={18}/>}<span><b>{t("下一步：生成当前集分镜","Next: create current storyboard","次へ：現在話の絵コンテ作成","下一步：生成目前集分鏡")}</b><small>{t("第 "+currentEpisodeForPlan.index+" 集 · 约 "+currentEpisodeTiming.recommendedClips+" 段","Episode "+currentEpisodeForPlan.index+" · about "+currentEpisodeTiming.recommendedClips+" clips","第"+currentEpisodeForPlan.index+"話・約"+currentEpisodeTiming.recommendedClips+"本","第 "+currentEpisodeForPlan.index+" 集 · 約 "+currentEpisodeTiming.recommendedClips+" 段")}</small></span><ChevronRight size={18}/></button>}</div>
        <div className="production-episode-list">{production.episodes.map(episode=>{const earlier=new Set(production.episodes.filter(x=>x.index<episode.index).flatMap(x=>x.character_card_ids));const returning=episode.character_card_ids.filter(id=>earlier.has(id));const first=episode.character_card_ids.filter(id=>!earlier.has(id));const isOpen=openEpisodeId===episode.id;return <article className={production.current_episode===episode.index?"production-episode current":"production-episode"} key={episode.id}>
          <header onClick={()=>setOpenEpisodeId(isOpen?null:episode.id)}><b>{String(episode.index).padStart(2,"0")}</b><div><input value={episode.title} onClick={e=>e.stopPropagation()} onChange={e=>updateEpisode(episode.id,"title",e.target.value)}/><span>{episode.logline||t("待补充本集梗概","Add episode logline","ログラインを追加","待補充本集梗概")}</span></div><div className="episode-cast-count"><span className="episode-timing">≈ {currentEpisodeTiming.recommendedClips} {t("段","clips","本","段")} · {currentEpisodeTiming.targetSeconds}s</span><span>{episode.character_card_ids.length} {t("名角色","cast","人","名角色")}</span>{returning.length>0&&<em>{returning.length} {t("名回归","returning","人再登場","名回歸")}</em>}</div>{isOpen?<ChevronUp size={18}/>:<ChevronDown size={18}/>}</header>
          {isOpen&&<div className="production-episode-body"><label>{t("本集一句话梗概","Episode logline","話のログライン","本集一句話梗概")}<textarea rows={2} value={episode.logline} onChange={e=>updateEpisode(episode.id,"logline",e.target.value)}/></label>
            <label>{t("本集完整剧情 / 剧本","Episode story / screenplay","話のストーリー / 脚本","本集完整劇情 / 劇本")}<textarea rows={7} value={episode.story} onChange={e=>updateEpisode(episode.id,"story",e.target.value)}/></label>
            <div className="episode-cast"><strong>{t("本集出场角色表","Episode cast","登場人物","本集出場角色表")}</strong><div>{production.cards.characters.map(card=><label key={card.id} className={episode.character_card_ids.includes(card.id)?"selected":""}><input type="checkbox" checked={episode.character_card_ids.includes(card.id)} onChange={()=>toggleEpisodeCharacter(episode,card.id)}/>{card.name}{returning.includes(card.id)?<em>{t("回归","Returning","再登場","回歸")}</em>:first.includes(card.id)?<em>{t("首次出场","First appearance","初登場","首次出場")}</em>:null}</label>)}</div>{!production.cards.characters.length&&<small>{t("先在卡库建立角色卡，AI 才能生成可追踪的每集角色表。","Create character cards first so AI can build a trackable episode cast.","追跡可能な登場人物表には、先に人物カードを作成してください。","先在卡庫建立角色卡，AI 才能生成可追蹤的每集角色表。")}</small>}</div>
            <label>{t("本集连续性与下集交接","Episode continuity handoff","連続性と次話への引継ぎ","本集連續性與下集交接")}<textarea rows={3} value={episode.continuity_notes} onChange={e=>updateEpisode(episode.id,"continuity_notes",e.target.value)}/></label>
            <div className="episode-next-step"><div className="episode-next-step-copy"><span><Check size={14}/>{t("本集剧情与角色表已准备","Episode story and cast are ready","物語と登場人物の準備完了","本集劇情與角色表已準備")}</span><strong>{t("下一步：生成第 "+episode.index+" 集分镜","Next: create Episode "+episode.index+" storyboard","次へ：第"+episode.index+"話の絵コンテを作成","下一步：生成第 "+episode.index+" 集分鏡")}</strong><small>{t("预计约 "+currentEpisodeTiming.recommendedClips+" 个 5–15 秒片段；完成后自动进入“分镜制作”。","About "+currentEpisodeTiming.recommendedClips+" clips of 5–15 seconds; Storyboard opens automatically when ready.","約"+currentEpisodeTiming.recommendedClips+"本（5〜15秒）。完了後、自動で絵コンテ制作を開きます。","預計約 "+currentEpisodeTiming.recommendedClips+" 個 5–15 秒片段；完成後自動進入「分鏡製作」。")}</small></div><button className="primary episode-plan-cta" disabled={production.task_state==="paused"||!!busy} onClick={()=>void planEpisodeClips(episode)}>{busy?<LoaderCircle className="spin" size={21}/>:<Clapperboard size={21}/>}<span><b>{t("生成本集分镜并进入下一步","Create storyboard & continue","絵コンテを作成して次へ","生成本集分鏡並進入下一步")}</b><small>{t("第 "+episode.index+" 集 · 约 "+currentEpisodeTiming.recommendedClips+" 段","Episode "+episode.index+" · about "+currentEpisodeTiming.recommendedClips+" clips","第"+episode.index+"話・約"+currentEpisodeTiming.recommendedClips+"本","第 "+episode.index+" 集 · 約 "+currentEpisodeTiming.recommendedClips+" 段")}</small></span><ChevronRight size={21}/></button></div></div>}
        </article>})}</div></>}
      </section>
      <section className="production-overview" hidden={productionPage!=="storyboard"}>
        <div><strong>{production.segments.length}</strong><span>{t("个动态片段","dynamic clips","個の動的クリップ","個動態片段")}</span></div>
        <div><strong>{totalSeconds}s / {currentEpisodeTiming.targetSeconds}s</strong><span>{t("生成时长 / 本集目标（续写重叠未扣除）","generated / episode target (before continuation overlap)","生成尺 / 話の目標（継続重複を除く前）","生成時長／本集目標（續寫重疊未扣除）")}</span></div>
        <div><strong>{ready}</strong><span>{t("当前规则 H3 工程","Current-rule H3 projects","現行ルールのH3プロジェクト","目前規則 H3 專案")}</span></div>
        <div className={legacyOnlyReady?"legacy-available":blockingStaleCount>0?"blocking-stale":""}><strong>{legacyOnlyReady?(outputs?.ready_count||0):blockingStaleCount}</strong><span>{legacyOnlyReady?t("旧版视频可用 · 升级可选","Legacy videos usable · upgrade optional","旧版映像を使用可・更新任意","舊版影片可用 · 升級可選"):t("内容变更后需要更新","updates required after content changes","内容変更後に更新が必要","內容變更後需要更新")}</span></div>
      </section>
      {productionPage==="storyboard"&&!!production.segments.length&&Math.abs(totalSeconds-currentEpisodeTiming.targetSeconds)>1&&<div className={"storyboard-fallback-warning card"+(legacyOnlyReady?" legacy-duration":"")}><div><strong>{legacyOnlyReady?t("旧版成片时长与当前目标不同","Legacy film length differs from the current target","旧版完成映像の尺が現在の目標と異なります","舊版成片時長與目前目標不同"):t("当前分镜总时长没有对齐本集目标","Storyboard duration does not match the episode target","絵コンテの合計尺が話の目標と一致していません","目前分鏡總時長未對齊本集目標")}</strong><span>{legacyOnlyReady?t("现有分镜与成片是 "+totalSeconds+" 秒，仍可正常查看和使用；当前目标为 "+currentEpisodeTiming.targetSeconds+" 秒。只有确实要补足时长时才需要重新规划，旧视频不会被删除。","The existing storyboard and film are "+totalSeconds+"s and remain usable; the current target is "+currentEpisodeTiming.targetSeconds+"s. Replan only if you actually want to fill the duration. Existing takes will not be deleted.","既存の絵コンテと完成版は"+totalSeconds+"秒で、そのまま使用できます。現在の目標は"+currentEpisodeTiming.targetSeconds+"秒です。尺を補いたい場合だけ再計画してください。旧テイクは削除されません。","現有分鏡與成片為 "+totalSeconds+" 秒，仍可正常查看和使用；目前目標為 "+currentEpisodeTiming.targetSeconds+" 秒。只有確實要補足時長時才需要重新規劃，舊影片不會被刪除。"):t("目前是 "+totalSeconds+" 秒，目标是 "+currentEpisodeTiming.targetSeconds+" 秒。直接重做提示词或视频不会增加缺少的剧情；请先重新 AI 规划，或手动调整片段时长。角色资料库和旧视频版本会保留。","The storyboard is "+totalSeconds+"s, while the target is "+currentEpisodeTiming.targetSeconds+"s. Rebuilding prompts or videos will not create the missing story time. Replan with AI or adjust clip durations manually; the character library and earlier takes are preserved.","現在は"+totalSeconds+"秒、目標は"+currentEpisodeTiming.targetSeconds+"秒です。プロンプトや映像の再作成だけでは不足する物語尺は増えません。AIで再計画するか、各クリップ尺を手動調整してください。人物資料庫と旧テイクは保持されます。","目前為 "+totalSeconds+" 秒，目標為 "+currentEpisodeTiming.targetSeconds+" 秒。只重做提示詞或影片不會補上缺少的劇情；請先重新 AI 規劃，或手動調整片段時長。角色資料庫與舊影片版本會保留。")}</span></div><button className="primary" disabled={production.task_state==="paused"||!!busy} onClick={()=>void plan(true)}><Sparkles size={17}/>{legacyOnlyReady?t("可选：按目标时长重新规划","Optional: replan to target","任意：目標尺へ再計画","可選：依目標時長重新規劃"):t("按目标时长重新 AI 规划","Replan to target duration","目標尺に合わせてAIで再計画","依目標時長重新 AI 規劃")}</button></div>}
      <section className="production-timings card" hidden={productionPage!=="output"} aria-label={t("制作耗时","Production timings","制作所要時間","製作耗時")}>
        <div className="production-timings-title"><Clock3 size={19}/><div><strong>{t("制作耗时记录","Production timing","制作時間の記録","製作耗時記錄")}</strong><span>{production.auto_prompt_repair?t("规划和提示词记录本地实际用时（包含模型装载与自动修复）；视频优先显示 ComfyUI 返回的实际执行时间，不再混入排队和页面等待。","Planning and prompts show actual local time, including model loading and automatic repairs. Video prefers ComfyUI execution time and excludes queue or browser waiting.","計画とプロンプトはモデル読込・自動修正を含む実測時間です。映像はComfyUIの実行時間を優先し、待機時間を除外します。","規劃和提示詞記錄本地實際用時（包含模型載入與自動修復）；影片優先顯示 ComfyUI 回傳的實際執行時間，不再混入排隊和頁面等待。"):t("规划和提示词记录本地实际用时；快速模式不包含提示词自动检查与修复。视频优先显示 ComfyUI 实际执行时间。","Planning and prompts show actual local time. Fast mode excludes automatic prompt review and repair. Video prefers actual ComfyUI execution time.","計画とプロンプトはローカル実測時間です。高速モードではプロンプトの自動検査と修正を含みません。映像はComfyUIの実行時間を優先します。","規劃和提示詞記錄本地實際用時；快速模式不包含提示詞自動檢查與修復。影片優先顯示 ComfyUI 實際執行時間。")}</span></div></div>
        <div className="production-timing-grid"><div><span>{t("剧集规划","Episode planning","エピソード計画","劇集規劃")}</span><strong>{formatSeconds(outputs?.timings.episode_plan_seconds??production.timings?.episode_plan_seconds)}</strong></div><div><span>{t("分镜 / 剧本规划","Storyboard planning","絵コンテ計画","分鏡／劇本規劃")}</span><strong>{formatSeconds(outputs?.timings.storyboard_plan_seconds??production.timings?.storyboard_plan_seconds)}</strong></div><div><span>{production.auto_prompt_repair?t("视频提示词（含修复）","Video prompts + repairs","映像プロンプト（修正含む）","影片提示詞（含修復）"):t("视频提示词（快速）","Video prompts (fast)","映像プロンプト（高速）","影片提示詞（快速）")}</span><strong>{formatSeconds(outputs?.timings.prompt_generation_seconds)}</strong></div><div><span>{t("视频生成（ComfyUI 实际执行）","Video render (actual ComfyUI execution)","映像生成（ComfyUI実行）","影片生成（ComfyUI 實際執行）")}</span><strong>{formatSeconds(outputs?.timings.video_generation_seconds)}</strong></div><div><span>{t("视频任务总耗时（含排队）","Video job wall time (including queue)","映像処理総時間（待機含む）","影片任務總耗時（含排隊）")}</span><strong>{formatSeconds(outputs?.timings.video_wall_seconds)}</strong></div><div><span>{t("最终合并","Final assembly","最終結合","最終合併")}</span><strong>{formatSeconds(outputs?.timings.merge_seconds??production.timings?.merge_seconds)}</strong></div></div>
      </section>
      <section className="production-settings card" hidden={productionPage!=="settings"}>
        <div className="section-title"><div><span className="eyebrow">{t("设置","SETTINGS","設定","設定")}</span><h2><Settings2 size={21}/>{t("设置","Settings","設定","設定")}</h2><p>{t("这里的参数应用到本项目之后创建或重建的每个 H3 分镜。修改尺寸会把已准备片段标记为需要重建。","These settings apply to every H3 clip created or rebuilt for this project. Changing the output shape marks prepared clips for rebuild.","この設定は今後作成・再構築する全H3クリップに適用されます。画面サイズを変えると準備済みクリップは再構築対象になります。","這裡的參數套用到本專案之後建立或重建的每個 H3 分鏡。修改尺寸會把已準備片段標記為需要重建。")}</p></div><button className="primary" onClick={()=>void run(t("保存设置","Save settings","設定を保存","儲存設定"),async()=>{await save();setNotice(t("统一制作设置已保存。","Production settings saved.","共通制作設定を保存しました。","統一製作設定已儲存。"))})}><Save size={17}/>{t("保存设置","Save settings","設定を保存","儲存設定")}</button></div>
        <div className="production-auto-keyframes-controls"><label>{t("卡图与手动关键帧生图配方","Card and manual keyframe image recipe","カード・手動キーフレーム画像レシピ","卡圖與手動關鍵影格生圖配方")}<select value={imageModel} onChange={e=>chooseImageModel(e.target.value)}>{!models.includes(imageModel)&&<option value={imageModel}>{imageModel} · {t("当前不可用","unavailable","利用不可","目前不可用")}</option>}{models.map(model=><option key={model} value={model}>{model}</option>)}</select></label><button onClick={()=>void run(t("刷新 ComfyUI 模型","Refresh ComfyUI models","ComfyUIモデルを更新","重新整理 ComfyUI 模型"),async()=>{await refreshImageModels()})}><RefreshCw size={16}/>{t("刷新模型检测","Refresh model check","モデルを再確認","重新整理模型檢查")}</button></div>
        <small>{t("Krea 2 为附件改造的可选 8 步无 LoRA 生图配方；只在模型与节点齐全时出现，不影响原工作流。","Krea 2 is the optional adapted eight-step no-LoRA image recipe. It appears only when all required models and nodes are present; original workflows are unchanged.","Krea 2は添付から改造した任意の8ステップ・LoRAなし画像レシピです。必要モデルとノードが揃う時だけ表示され、元のフローは変えません。","Krea 2 是附件改造的可選 8 步無 LoRA 生圖配方；僅在模型與節點齊全時出現，不影響原工作流。")}</small>
        <label>{t("视频提示词规则","Video prompt rules","映像プロンプト規則","影片提示詞規則")}<select value={production.prompt_version==="storyboard_narrative"?"continuity_director":production.prompt_version||"classic"} onChange={e=>updateField("prompt_version",e.target.value as Production["prompt_version"])}><option value="classic">{t("原版 H3 · 已加强防重复与风格锁定","Classic H3 · improved cast and style locks","従来版H3・重複と画風を改善","原版 H3 · 已加強防重複與風格鎖定")}</option><option value="continuity_director">{t("导演连续性 · 叙事导演稿","Director continuity · narrative storyboard","監督連続性・絵コンテ叙述","導演連續性 · 敘事導演稿")}</option></select><small>{t("两个版本都已加强角色绑定；导演版更精简。保存后重做提示词才作用于新视频，已有视频不变。","Both versions have stronger identity safeguards; Director is more concise. Save and regenerate prompts for new videos. Existing videos remain unchanged.","両版とも人物の対応付けを強化。監督版はより簡潔です。保存後にプロンプトを再生成すると新しい映像に反映され、既存映像は変わりません。","兩個版本都已加強角色綁定；導演版更精簡。儲存後重做提示詞才作用於新影片，已有影片不變。")}</small></label>
        <div className="production-setting-grid">
          <label>{t("视频画幅","Video aspect ratio","映像アスペクト比","影片畫幅")}<select value={production.video_aspect_ratio} onChange={e=>updateField("video_aspect_ratio",e.target.value)}>{PRODUCTION_ASPECT_RATIOS.map(value=><option key={value} value={value}>{value}</option>)}</select><small>{t("全项目统一；续写已有 MMH3 时仍以源片尺寸为准。","Shared by the project; MMH3 continuation still preserves its source size.","プロジェクト共通。MMH3継続時は元映像サイズを維持します。","全專案統一；續寫既有 MMH3 時仍以來源片尺寸為準。")}</small></label>
          <label>{t("视频分辨率","Video resolution","映像解像度","影片解析度")}<select value={production.video_resolution} onChange={e=>updateField("video_resolution",e.target.value)}>{["0.3","0.5","0.7","1.0"].map(value=><option key={value} value={value}>{value} MP{value==="0.3"?t(" · 快速预览"," · quick preview","・高速プレビュー"," · 快速預覽"):""}</option>)}</select><small>{t("分辨率越高，显存占用和生成时间越大。","Higher resolution uses more VRAM and render time.","高解像度ほどVRAMと生成時間が増えます。","解析度越高，顯示記憶體占用和生成時間越大。")}</small></label>
          <label>{t("质量配方","Quality recipe","品質レシピ","品質配方")}<select value={production.video_quality} onChange={e=>updateQuality(e.target.value as Production["video_quality"])}><option value="fast">{t("已验证快速配方","Fast tested recipe","検証済み高速レシピ","已驗證快速配方")}</option><option value="detailed">{t("双倍步数对比","Double-step comparison","倍ステップ比較","雙倍步數對比")}</option><option value="lora8" disabled={production.source_mode!=="ref2va"}>{t("8步 LoRA 加速","8-step LoRA acceleration","8ステップLoRA加速","8步 LoRA 加速")}</option></select><small>{production.video_quality==="lora8"?t("仅参考图模式；使用附件流程的 8 步、LoRA 0.5 和声音输出。原流程不变。","Reference mode only. Uses the supplied 8-step workflow, LoRA at 0.5 and audio output. The original workflow stays unchanged.","参照画像モード専用。添付の8ステップ、LoRA 0.5、音声出力を使用。元のフローは変更しません。","僅參考圖模式；使用附件流程的 8 步、LoRA 0.5 和聲音輸出。原流程不變。"):t("详细配方更慢，不保证每个镜头都更好。","Detailed is slower and is not guaranteed to improve every shot.","詳細設定は遅く、すべてのショットで品質向上を保証しません。","詳細配方較慢，不保證每個鏡頭都更好。")}</small></label>
          <label>{t("采样步数","Sampling steps","サンプリングステップ","採樣步數")}<select value={production.video_quality==="lora8"?"auto":production.video_steps} disabled={production.video_quality==="lora8"} onChange={e=>updateField("video_steps",e.target.value==="auto"?"auto":Number(e.target.value))}><option value="auto">{production.video_quality==="lora8"?t("配方固定 8 步","Fixed at 8 steps","8ステップ固定","配方固定 8 步"):t("使用配方默认值","Recipe default","レシピ既定値","使用配方預設值")}</option>{[4,8,16].map(value=><option key={value} value={value}>{value} {t("步","steps","ステップ","步")}</option>)}</select><small>{t("通常保持自动；只在对比测试时手动指定。","Keep Auto normally; set this only for controlled comparisons.","通常は自動のままにし、比較テスト時だけ指定します。","通常保持自動；只在對比測試時手動指定。")}</small></label>
        </div>
        <div className="production-auto-keyframes">
          <div className="production-auto-keyframes-head"><div><strong>{t("提示词自动检查与修复","Automatic prompt review and repair","プロンプト自動検査と修正","提示詞自動檢查與修復")}</strong><p>{t("默认关闭并使用快速模式：每段提示词只生成一次，仅做基本格式校验，然后直接生成视频。需要更严格地检查角色、对白、镜头和声音时可手动开启；安全问题最多自动修复两轮。","Off by default for fast mode: each prompt is generated once, receives only basic format validation, and proceeds directly to video rendering. Turn it on when stricter cast, dialogue, camera and audio review is needed; safe issues may be repaired automatically up to twice.","既定ではオフの高速モードです。各プロンプトを1回だけ生成し、基本形式を確認してすぐ映像生成へ進みます。人物・台詞・カメラ・音声を厳密に検査したい場合は手動でオンにでき、安全な問題は最大2回自動修正します。","預設關閉並使用快速模式：每段提示詞只生成一次，僅做基本格式校驗，然後直接生成影片。需要更嚴格檢查角色、對白、鏡頭和聲音時可手動開啟；安全問題最多自動修復兩輪。")}</p></div><label className="auto-merge"><input type="checkbox" checked={production.auto_prompt_repair===true} onChange={e=>updateField("auto_prompt_repair",e.target.checked)}/><span>{production.auto_prompt_repair===true?t("已开启","On","オン","已開啟"):t("快速模式","Fast mode","高速モード","快速模式")}</span></label></div>
        </div>
        <div className="production-auto-keyframes">
          <div className="production-auto-keyframes-head"><div><strong>{t("自动接续上一段结尾","Continue from the preceding clip automatically","前のクリップの結末から自動継続","自動接續上一段結尾")}</strong><p>{t("默认关闭。开启后按分镜顺序生成时，下一段会使用上一段已采用视频保存的 .mmh3 动作与声音状态；首段会自动保存续接状态。前段未完成或没有有效状态时会停下提示，不会偷偷改成普通新镜头。只支持内置 H3 参考图流程；续接段最多 13 秒新画面，合片会自动去掉重叠开头。","Off by default. In storyboard order, each following clip uses the adopted preceding take's verified .mmh3 motion and audio state. The first clip saves that state. Missing state stops with an explanation rather than silently starting a new shot. Built-in H3 reference workflows only; continued clips support up to 13 seconds of new footage. Assembly removes the repeated opening.","初期設定はオフ。順番に生成すると前クリップの採用テイクに保存された.mmH3の動きと音声を継承します。元データがなければ停止します。内蔵H3参照フロー専用、継続部分の新規映像は最大13秒です。結合時に重複部分を除きます。","預設關閉。按分鏡順序生成時，下一段使用上一段採用影片儲存的 .mmh3 動作與聲音狀態；首段會儲存續接狀態。前段未完成或無有效狀態時會停止提示，不會暗中改為新鏡頭。僅支援內置 H3 參考圖流程；續接段最多 13 秒新畫面，合片會去掉重疊開頭。")}</p></div><label className="auto-merge"><input type="checkbox" checked={!!production.auto_continue_previous} onChange={e=>updateField("auto_continue_previous",e.target.checked)}/><span>{production.auto_continue_previous?t("已开启","On","オン","已開啟"):t("关闭","Off","オフ","關閉")}</span></label></div>
        </div>
        <div className="production-auto-keyframes">
          <div className="production-auto-keyframes-head"><div><strong>{t("生成后按需质检（不自动运行）","Optional QC after rendering (never automatic)","生成後の任意検査（自動実行なし）","生成後按需質檢（不自動執行）")}</strong><p>{t("整集和单段视频使用同一流程：先保证提示词通过生成前检查，再生成视频并自动合并初版。系统不会自行运行视觉质检；只有你看完觉得不满意时，才从“视频与成片”启动单个或批量 AI 质检，并决定人工放行或批准自动修复。","Episode and single-clip renders use the same flow: prompts must pass pre-render checks, then videos render and the initial cut is assembled automatically. Visual QC never starts on its own. Only after watching and finding a problem do you start individual or batch AI QC in Videos & Film and choose human acceptance or an approved automatic repair.","一括制作と単体生成は同じ流れです。プロンプトの生成前検査後に映像を生成し、初版を自動結合します。映像検査は自動実行されません。確認後に不満がある場合だけ、映像と完成版で個別または一括AI検査を開始し、手動承認または自動修正を選びます。","整集和單段影片使用同一流程：先保證提示詞通過生成前檢查，再生成影片並自動合併初版。系統不會自行執行視覺質檢；只有看完覺得不滿意時，才從「影片與成片」啟動單個或批量 AI 質檢，並決定人工放行或批准自動修復。")}</p></div><span className="production-setting-mode"><Check size={15}/>{t("按需启动","On demand","必要時に開始","按需啟動")}</span></div>
        </div>
        <div className="production-auto-keyframes">
          <div className="production-auto-keyframes-head"><div><strong>{t("自动补环境关键帧","Automatic environment keyframes","背景キーフレームの自動補完","自動補環境關鍵影格")}</strong><p>{t("默认关闭。开启后，一键生成会在提示词和视频之前，为缺少环境参考的新场景最多生成 3 张背景图；已有参考图或片段关键帧时跳过。不会占用 H3 的 9 个参考图位。","Off by default. When enabled, one-click production first makes up to three background images for new locations missing environment references. Existing references and keyframes are skipped. These do not use H3's nine image slots.","初期設定はオフ。オンにすると、一括制作時に背景参照のない新しい場所へ最大3枚の背景画像を先に生成します。既存の参照やキーフレームは省略し、H3の9画像枠は使用しません。","預設關閉。開啟後，一鍵生成會先為缺少環境參考的新場景補最多 3 張背景圖；已有參考圖或關鍵影格則跳過，不佔 H3 的 9 個參考圖位。")}</p></div><label className="auto-merge"><input type="checkbox" checked={!!production.auto_keyframes_enabled} onChange={e=>updateField("auto_keyframes_enabled",e.target.checked)}/><span>{production.auto_keyframes_enabled?t("已开启","On","オン","已開啟"):t("关闭","Off","オフ","關閉")}</span></label></div>
          {production.auto_keyframes_enabled&&<div className="production-auto-keyframes-controls"><label>{t("本地生图模型","Local image model","ローカル画像モデル","本地生圖模型")}<select value={production.auto_keyframe_model} onChange={e=>updateField("auto_keyframe_model",e.target.value)}>{Array.from(new Set([production.auto_keyframe_model,...models])).filter(Boolean).map(model=><option key={model} value={model}>{model}{!models.includes(model)?t(" · 当前未检测到"," · not detected","・未検出"," · 目前未偵測到"):""}</option>)}</select></label><button onClick={()=>void run(t("检查自动关键帧建议","Preview automatic keyframes","自動キーフレーム案を確認","檢查自動關鍵影格建議"),async()=>{const saved=await save();const result=await api("/productions/"+saved.id+"/keyframe-suggestions") as {suggestions:{segment_id:string;index:number;reason:string;prompt:string}[]};setAutoKeyframeSuggestions(result.suggestions);})}>{t("预览建议","Preview suggestions","候補を確認","預覽建議")}</button></div>}
          {production.auto_keyframes_enabled&&autoKeyframeSuggestions.length>0&&<div className="production-auto-keyframes-preview"><strong>{t("本次预计补图","Suggested images","生成候補","本次預計補圖")}</strong>{autoKeyframeSuggestions.map(item=><div key={item.segment_id}><b>{t("第 "+item.index+" 段","Clip "+item.index,"クリップ "+item.index,"第 "+item.index+" 段")}</b><span>{t("新场景缺少环境参考图","New location lacks an environment reference","新しい場所に背景参照がありません","新場景缺少環境參考圖")}</span></div>)}</div>}
          {production.auto_keyframes_enabled&&<small>{t("请先保存设置。生图仍由本机 ComfyUI 执行，可能占用显存；失败时一键流程会停在视频生成之前。","Save settings first. Local ComfyUI performs image generation and may use VRAM; a failure stops one-click production before video submission.","先に設定を保存してください。画像生成はローカルComfyUIで実行され、VRAMを使います。失敗時は映像送信前に停止します。","請先儲存設定。生圖由本機 ComfyUI 執行，可能占用顯示記憶體；失敗時一鍵流程會在提交影片前停止。")}</small>}
        </div>
        <div className="production-settings-footer"><span className="production-setting-mode"><Check size={15}/>{t("固定流程：自动合并初版，修复后自动更新","Fixed flow: assemble the initial cut and update it after repairs","固定フロー：初版を自動結合し、修正後に更新","固定流程：自動合併初版，修復後自動更新")}</span><button onClick={()=>onStudio()}>{t("打开工作室母版设置","Open Studio master project","Studioの元プロジェクト設定を開く","開啟工作室母版設定")}</button></div>
      </section>
      <section className="production-workflows card" hidden={productionPage!=="settings"}>
        <div className="section-title"><div><span className="eyebrow">{t("COMFYUI 视频工作流","COMFYUI VIDEO WORKFLOWS","COMFYUI 映像ワークフロー","COMFYUI 影片工作流")}</span><h2><Video size={20}/>{t("视频工作流库","Video workflow library","映像ワークフロー庫","影片工作流庫")}</h2><p>{t("内置 H3/MMH3 流程保持原样并永远作为默认。可追加导入可信的 ComfyUI API JSON；系统会确认 H3 条件节点与单一 SaveVideo 输出，再统一注入本段提示词、参考图、Seed 和项目目录。自定义节点仍由本机 ComfyUI 执行，请只导入你信任的工作流。","The built-in H3/MMH3 workflow remains unchanged and default. Import trusted ComfyUI API JSON; Studio verifies an H3 conditioning node and one SaveVideo output, then injects this clip's prompt, references, seed and project folder. Custom nodes still run inside your local ComfyUI, so import only workflows you trust.","内蔵H3/MMH3フローは変更せず既定のままです。信頼できるComfyUI API JSONを追加すると、H3条件ノードと単一SaveVideo出力を確認し、クリップのプロンプト・参照・Seed・プロジェクト保存先を注入します。カスタムノードはローカルComfyUIで実行されるため、信頼できるフローだけを読み込んでください。","內置 H3/MMH3 流程保持原樣並永遠作為預設。可追加匯入可信的 ComfyUI API JSON；系統會確認 H3 條件節點與單一 SaveVideo 輸出，再統一注入本段提示詞、參考圖、Seed 和專案目錄。自訂節點仍由本機 ComfyUI 執行，請只匯入你信任的工作流。")}</p></div><label className="production-upload-button"><Upload size={16}/>{t("导入 API workflow JSON","Import API workflow JSON","API workflow JSONを読込","匯入 API workflow JSON")}<input type="file" hidden accept="application/json,.json" onChange={e=>{const file=e.target.files?.[0];if(file)void importVideoWorkflow(file);e.currentTarget.value=""}}/></label></div>
        <div className="production-workflow-list">{videoWorkflows.map(workflow=><article key={workflow.id} className={workflow.builtin?"builtin":""}><div><strong>{workflow.id==="builtin"?t("H3 Studio · 内置已验证流程","H3 Studio · built-in tested workflow","H3 Studio・内蔵検証済みフロー","H3 Studio · 內置已驗證流程"):workflow.id==="h3_ref8_lora_accel"?t("8步 LoRA 加速","8-step LoRA acceleration","8ステップLoRA加速","8步 LoRA 加速"):workflow.name}</strong>{workflow.builtin&&<em>{workflow.id==="builtin"?t("默认 / 不替换","Default · unchanged","既定・変更なし","預設／不取代"):t("可选 / 不替换","Optional · unchanged original","任意・元のフローは維持","可選／不取代")}</em>}<span>{workflow.id==="builtin"?t("随 Prompt Studio 提供、保持不变的 H3/MMH3 稳定流程。","The unchanged, measured H3/MMH3 workflow shipped with Prompt Studio.","Prompt Studio付属の、変更されない検証済みH3/MMH3フローです。","Prompt Studio 隨附、保持不變的 H3/MMH3 穩定流程。"):workflow.id==="h3_ref8_lora_accel"?t("附件改造：8 步采样、LoRA 强度 0.5；提示词、参考图、声音、尺寸与输出目录仍由软件注入。","Adapted from the supplied workflow: 8 steps and LoRA 0.5; Studio still supplies prompt, references, audio, size and output folder.","添付フローを適用：8ステップ、LoRA 0.5。プロンプト・参照・音声・サイズ・出力先はStudioが設定します。","附件改造：8 步採樣、LoRA 強度 0.5；提示詞、參考圖、聲音、尺寸與輸出目錄仍由軟體注入。"):workflow.description}</span></div><div>{workflow.modes.map(mode=><code key={mode}>{mode}</code>)}{!workflow.builtin&&<button className="icon danger" onClick={()=>void deleteVideoWorkflow(workflow)} title={t("删除工作流","Delete workflow","ワークフローを削除","刪除工作流")}><Trash2 size={15}/></button>}</div></article>)}</div>
      </section>
      <section className="segment-list" id="production-storyboards" hidden={productionPage!=="storyboard"}>
        {production.planner==="local_heuristic"&&!!production.segments.length&&<div className="storyboard-fallback-warning card"><div><strong>{t("当前是故障兜底分镜，不建议直接生成视频","This is a recovery storyboard. Do not render it yet.","現在は障害時の代替絵コンテです。このまま映像化しないでください。","目前是故障備援分鏡，不建議直接生成影片")}</strong><span>{t("本地 AI 上次没有完成写回，这些片段可能只是原文机械切分。请重新 AI 规划；角色资料库和已有视频版本不会被删除。","Local AI did not finish the previous plan, so these clips may be mechanical source slices. Replan with AI; the character library and existing video versions are preserved.","前回のローカルAI計画が完了せず、原文を機械的に分割した可能性があります。AIで再計画してください。キャラクター資料庫と既存の映像版は保持されます。","本地 AI 上次沒有完成寫回，這些片段可能只是原文機械切分。請重新 AI 規劃；角色資料庫和已有影片版本不會被刪除。")}</span></div><button className="primary" disabled={production.task_state==="paused"||!!busy} onClick={()=>void plan(true)}><Sparkles size={17}/>{t("重新 AI 规划本集分镜","Replan this episode with AI","この話をAIで再計画","重新 AI 規劃本集分鏡")}</button></div>}
        <div className="production-storyboard-head card"><div><span className="eyebrow">{t("分镜片段","STORYBOARD CLIPS","絵コンテクリップ","分鏡片段")}</span><h2><Clapperboard size={20}/>{t("当前集分镜制作","Current episode storyboard","現在話の絵コンテ制作","目前集分鏡製作")}</h2><p>{t("先按约 10 秒估算段数，再由剧情把每段调整到 5–15 秒，并让总生成时长贴合本集目标。AI 拆段后仍可人工增删、排序和编辑。","Count is estimated at roughly 10s per clip, then story needs vary each clip within 5–15s while total generated duration follows the episode target. You can still add, remove, reorder and edit after AI planning.","約10秒を基準に本数を見積もり、物語に応じて各クリップを5〜15秒で調整し、合計生成尺を話の目標に合わせます。AI計画後も追加・削除・並べ替え・編集が可能です。","先按約 10 秒估算段數，再由劇情把每段調整到 5–15 秒，並讓總生成時長貼合本集目標。AI 拆段後仍可人工增刪、排序和編輯。")}</p></div><div className="storyboard-head-actions"><span>{production.segments.length} {t("段","clips","件","段")} · {totalSeconds}/{currentEpisodeTiming.targetSeconds}s</span><button disabled={production.task_state==="paused"||!!busy||production.segments.length>=64} onClick={()=>addSegment()}><Plus size={16}/>{t("新增片段","Add clip","クリップを追加","新增片段")}</button></div></div>
        {!!production.segments.length&&<div className={production.preflight_report?.status==="error"?"storyboard-contract-summary error":production.preflight_report?.status==="warning"?"storyboard-contract-summary warning":"storyboard-contract-summary ok"}>
          <div><strong>{t("剧本覆盖","Script coverage","脚本カバレッジ","劇本覆蓋")}</strong><span>{production.coverage_report?.status==="error"?t("发现漏项、重复、对白或顺序问题","Missing, duplicate, dialogue or order issue found","欠落・重複・台詞・順序の問題あり","發現漏項、重複、對白或順序問題"):t("原场景、段落、对白与剧情事件已绑定","Scenes, paragraphs, dialogue and events are bound","場面・段落・台詞・出来事を紐付け済み","原場景、段落、對白與劇情事件已綁定")}</span></div>
          <div><strong>{t("相邻连续性","Adjacent continuity","隣接連続性","相鄰連續性")}</strong><span>{production.continuity_report?.status==="error"?t("存在角色、视线、轴线、动作或道具冲突","Cast, eyeline, axis, action or prop conflict","人物・視線・軸・動作・小道具の衝突あり","存在角色、視線、軸線、動作或道具衝突"):t("已检查首尾状态与剪辑契约","Boundary state and edit contracts checked","境界状態と編集契約を確認済み","已檢查首尾狀態與剪輯契約")}</span></div>
          <div><strong>{t("镜头质量预检","Shot quality preflight","ショット品質事前確認","鏡頭品質預檢")}</strong><span>{production.preflight_report?.status==="error"?t("存在生成前必须修正的冲突","Blocking contradictions must be fixed before generation","生成前に修正すべき矛盾があります","存在生成前必須修正的衝突"):production.preflight_report?.status==="warning"?t("可以继续生成；多人或动作过密镜头会给出拆镜建议并留待最终质检","Generation continues; dense cast/action shots receive split suggestions for final review","生成は継続します。人物・動作が過密なショットには分割案を示し、最終確認で重点確認します","可以繼續生成；多人或動作過密鏡頭會給出拆鏡建議並留待最終質檢"):t("动作、机位、对白与角色承载量已检查","Action, camera, dialogue and cast capacity checked","動作・カメラ・台詞・人物数を確認済み","動作、機位、對白與角色承載量已檢查")}</span></div>
          {production.coverage_report?.counts&&<em>{production.coverage_report.counts.scenes} {t("场","scenes","場面","場")} · {production.coverage_report.counts.paragraphs} {t("段原文","source rows","原文行","段原文")} · {production.coverage_report.counts.dialogue} {t("句对白","dialogue lines","台詞","句對白")}</em>}
        </div>}
        {!!production.segments.length&&<section className="storyboard-keyframe-planner card"><div className="section-title"><div><span className="eyebrow">{t("AI 关键帧检查","AI KEYFRAME REVIEW","AI キーフレーム確認","AI 關鍵影格檢查")}</span><h3>{t("分镜关键帧建议与批量生图","Keyframe review & batch images","キーフレーム候補と一括生成","分鏡關鍵影格建議與批量生圖")}</h3><p>{t("本地 LLM 按剧情、动作、出场角色和画风判断哪些段需要补图。先审核提示词，确认后再逐张提交 ComfyUI；已有关键帧自动跳过。","The local LLM reviews story, action, cast and visual style. Edit its prompts before submitting images sequentially to ComfyUI. Clips with existing keyframes are skipped.","ローカルLLMが物語・動作・出演者・画風を確認します。プロンプトを編集後、ComfyUIへ順番に送信します。既存画像のあるクリップは省略します。","本地 LLM 按劇情、動作、出場角色和畫風判斷哪些段需要補圖。先審核提示詞，再逐張提交 ComfyUI；已有關鍵影格會跳過。")}</p></div><div className="production-actions"><button disabled={production.task_state==="paused"||!!busy} onClick={()=>void analyseKeyframes()}><Sparkles size={16}/>{t("AI 分析需要的关键帧","AI review keyframes","AIで画像候補を分析","AI 分析需要的關鍵影格")}</button><button className="primary" disabled={production.task_state==="paused"||!!busy||!keyframeSuggestions.length||!models.includes(imageModel)} onClick={()=>void generateSuggestedKeyframes()}><ImagePlus size={16}/>{t("批量生成建议图","Generate suggested images","候補画像を一括生成","批量生成建議圖")}</button></div></div>
          {keyframeSuggestions.map(item=><div className="storyboard-keyframe-suggestion" key={item.segment_id}><div><strong>{t("第 "+item.index+" 段","Clip "+item.index,"クリップ "+item.index,"第 "+item.index+" 段")}</strong><small>{item.reason}</small><button className="icon" title={t("删除此建议","Remove suggestion","候補を削除","刪除此建議")} onClick={()=>setKeyframeSuggestions(rows=>rows.filter(row=>row.segment_id!==item.segment_id))}><X size={16}/></button></div><textarea rows={3} value={item.prompt} onChange={e=>setKeyframeSuggestions(rows=>rows.map(row=>row.segment_id===item.segment_id?{...row,prompt:e.target.value}:row))}/></div>)}
        </section>}
        {!!production.segments.length&&<div className={"storyboard-batch-bar card"+(legacyOnlyReady?" legacy-ready":"")}><div className="storyboard-batch-copy"><span className="eyebrow">{t("整集自动制作","EPISODE AUTOMATION","エピソード自動制作","整集自動製作")}</span><strong>{t("整集制作控制台","Episode production console","エピソード制作コンソール","整集製作控制台")}</strong><span>{legacyOnlyReady?t("旧版视频和成片均可继续使用；升级到新规则是可选操作，不会自动重做。","Legacy takes and the assembled film remain usable. Upgrading to the new rules is optional and never starts automatically.","旧版映像と完成版はそのまま使用できます。新ルールへの更新は任意で、自動再生成は始まりません。","舊版影片和成片都可繼續使用；升級到新規則是可選操作，不會自動重做。"):t("中断后可从缺失处续跑；“全部重做”才会建立新版本，旧提示词与视频仍然保留。","Interrupted runs resume from missing work. Only Rebuild all creates new versions; earlier prompts and video takes remain available.","中断後は不足分から再開できます。「すべて再作成」のみ新しい版を作り、以前のプロンプトと映像を保持します。","中斷後可從缺失處續跑；「全部重做」才會建立新版本，舊提示詞與影片仍然保留。")}</span><div className="storyboard-batch-progress"><span className={ready===production.segments.length?"complete":""}>{t("当前 H3 工程","Current H3 projects","現在のH3プロジェクト","目前 H3 專案")} <b>{ready}/{production.segments.length}</b></span>{legacyUpgradeCount>0&&<span className="legacy"><b>{legacyUpgradeCount}</b> {t("段旧版可用 · 可选升级","legacy clips usable · optional upgrade","件の旧版を使用可能・更新は任意","段舊版可用 · 可選升級")}</span>}{legacyReviewRunning&&<span className="legacy"><LoaderCircle className="spin" size={12}/>{t("旧视频后台质检中","Reviewing legacy takes","旧版映像を検査中","舊影片背景質檢中")}</span>}<span className={(outputs?.ready_count||0)===production.segments.length?"complete":""}>{t("视频","Videos","映像","影片")} <b>{outputs?.ready_count||0}/{production.segments.length}</b></span><span className={outputs?.final_ready?"complete":""}>{t("最终成片","Final film","最終映像","最終成片")} <b>{outputs?.final_ready?t("已完成","Ready","完成","已完成"):t("待合并","Pending","未結合","待合併")}</b></span></div></div>
          <div className="storyboard-batch-main-actions"><button className="primary batch-all" disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>legacyOnlyReady&&!authoredTimingNeedsUpdate?setProductionPage("output"):void generateEpisodeFilm()}>{automationActive?<LoaderCircle className="spin" size={18}/>:<Film size={18}/>} {automationActive?t("后台制作 "+(automation?.completed||0)+"/"+(automation?.total||production.segments.length),"Background production "+(automation?.completed||0)+"/"+(automation?.total||production.segments.length),"バックグラウンド制作 "+(automation?.completed||0)+"/"+(automation?.total||production.segments.length),"背景製作 "+(automation?.completed||0)+"/"+(automation?.total||production.segments.length)):bulkAction==="all"?t("正在启动本集…","Starting this episode…","この話を開始中…","正在啟動本集…"):authoredTimingNeedsUpdate?updateTimedStoryboardLabel:legacyOnlyReady?t("查看旧版视频与成片","View legacy videos and film","旧版映像と完成版を見る","查看舊版影片與成片"):blockingStaleCount>0?t("更新并重做 "+blockingStaleCount+" 段","Update and remake "+blockingStaleCount+" clips",blockingStaleCount+" 件を更新して再制作","更新並重做 "+blockingStaleCount+" 段"):(outputs?.uncertain_jobs||0)>0?t("核对并继续本集","Check & resume episode","確認してこの話を続行","核對並繼續本集"):outputs?.final_ready?t("检查并补齐本集","Check episode","この話を確認","檢查並補齊本集"):(outputs?.ready_count||0)>=production.segments.length?t("合并本集成片","Assemble episode","この話を結合","合併本集成片"):(outputs?.ready_count||0)>0?t("继续完成本集 · 还差 "+Math.max(0,production.segments.length-(outputs?.ready_count||0))+" 段","Resume episode · "+Math.max(0,production.segments.length-(outputs?.ready_count||0))+" clips left","この話を続行・残り "+Math.max(0,production.segments.length-(outputs?.ready_count||0))+" 件","繼續完成本集 · 尚差 "+Math.max(0,production.segments.length-(outputs?.ready_count||0))+" 段"):t("一键完成本集","Complete this episode","この話を一括完成","一鍵完成本集")}</button>
            <button className={production.task_state==="paused"?"batch-task-toggle resume":"batch-task-toggle pause"} disabled={taskStateBusy} onClick={()=>void setTaskState(production.task_state==="paused"?"active":"paused")}>{production.task_state==="paused"?<Play size={17}/>:<Pause size={17}/>}<span>{taskStateBusy?t("正在保存…","Saving…","保存中…","正在儲存…"):production.task_state==="paused"?t("恢复任务","Resume task","タスクを再開","恢復任務"):busy?t("暂停后台队列","Pause background queue","バックグラウンドキューを一時停止","暫停背景佇列"):t("暂停本集","Pause episode","この話を一時停止","暫停本集")}</span></button></div>
          <div className="storyboard-batch-actions">
            <div className="batch-action-group batch-action-primary"><span>{t("补齐缺失","Fill missing","不足分を補完","補齊缺失")}</span><div>
              <button disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void generateAllPrompts()}><Sparkles size={16}/>{bulkAction==="prompts"?t("生成中…","Generating…","生成中…","生成中…"):t("提示词","Prompts","プロンプト","提示詞")}</button>
              <button disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void generateAllVideos()}><Play size={16}/>{bulkAction==="videos"?t("生成中…","Generating…","生成中…","生成中…"):t("视频","Videos","映像","影片")}</button>
              <button disabled={production.task_state==="paused"||!!busy} onClick={()=>void prepareMissing()}><Check size={16}/>{legacyOnlyReady?t("升级 H3 工程","Upgrade H3 projects","H3プロジェクトを更新","升級 H3 專案"):t("H3 工程","H3 projects","H3プロジェクト","H3 專案")}</button>
            </div></div>
            <div className="batch-action-group batch-action-maintenance"><span>{t("维护与升级","Maintenance & upgrades","保守と更新","維護與升級")}</span><div>
              <button disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void generateAllPrompts(true)}><RefreshCw size={16}/>{bulkAction==="redo-prompts"?t("重做中…","Rebuilding…","再作成中…","重做中…"):t("提示词","Prompts","プロンプト","提示詞")}</button>
              <button disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void generateAllVideos(true)}><RefreshCw size={16}/>{bulkAction==="redo-videos"?t("重做中…","Rebuilding…","再作成中…","重做中…"):t("视频","Videos","映像","影片")}</button>
              {legacyUpgradeCount>0&&<button className="legacy-upgrade-action" disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void upgradeLegacyClips()}><RefreshCw size={16}/>{t("升级旧版 "+legacyUpgradeCount+" 段","Upgrade "+legacyUpgradeCount+" legacy clips","旧版 "+legacyUpgradeCount+" 件を更新","升級舊版 "+legacyUpgradeCount+" 段")}</button>}
              {(legacyUnreviewedCount>0||legacyReviewRunning)&&<button className="legacy-review-action" disabled={production.task_state==="paused"||!!busy||legacyReviewRunning||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void reviewLegacyVideos()}>{legacyReviewRunning?<LoaderCircle className="spin" size={16}/>:<Check size={16}/>} {legacyReviewRunning?t("后台质检旧视频…","Reviewing legacy takes…","旧版映像を検査中…","背景質檢舊影片…"):t("只质检旧视频 "+legacyUnreviewedCount,"Review "+legacyUnreviewedCount+" legacy takes","旧版映像 "+legacyUnreviewedCount+" 件だけ検査","只質檢舊影片 "+legacyUnreviewedCount)}</button>}
            </div></div>
          </div>
        </div>}
        {!!production.segments.length&&<div className={"segment-selection-toolbar card"+(selectedSegmentIds.length?" has-selection":"")}><div><span className="eyebrow">{t("选中重做","SELECTIVE REBUILD","選択再生成","選取重做")}</span><strong>{t("选中分镜批量更新","Update selected clips","選択クリップを一括更新","選取分鏡批量更新")}</strong><small>{t("需要更新的分镜会以橙色边框和醒目标记显示；也可勾选任意其它分镜。不会重新规划分镜。","Clips needing an update use an amber border and prominent badge. You may select any other clips too. The storyboard is not replanned.","更新が必要なクリップはオレンジの枠と目立つ表示になります。任意のクリップも選択でき、絵コンテは再計画しません。","需要更新的分鏡會以橙色邊框和醒目標記顯示；也可勾選任意其他分鏡。不會重新規劃分鏡。")}</small></div><div className="segment-selection-summary"><span><b>{updateCandidateIds.length}</b>{t(" 段建议更新"," clips suggested"," 件を更新推奨"," 段建議更新")}</span><span><b>{selectedSegmentIds.length}</b>{t(" 段已选"," selected"," 件選択済み"," 段已選")}</span></div><div className="segment-selection-actions"><button disabled={!updateCandidateIds.length||!!busy||automationActive} onClick={selectUpdateCandidates}><Check size={16}/>{updateCandidateIds.length>0&&updateCandidateIds.every(id=>selectedSegmentSet.has(id))?t("取消需更新选择","Deselect suggested","推奨選択を解除","取消需更新選擇"):t("全选需更新 "+updateCandidateIds.length,"Select suggested "+updateCandidateIds.length,"更新推奨を全選択 "+updateCandidateIds.length,"全選需更新 "+updateCandidateIds.length)}</button><button disabled={!selectedSegmentIds.length||!!busy} onClick={()=>setSelectedSegmentIds([])}><X size={16}/>{t("清除选择","Clear","選択解除","清除選擇")}</button><button className="primary" disabled={!selectedSegmentIds.length||production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void regenerateSelectedSegments()}>{bulkAction==="selected"?<LoaderCircle className="spin" size={17}/>:<RefreshCw size={17}/>} {bulkAction==="selected"?t("正在更新选中分镜…","Updating selection…","選択クリップを更新中…","正在更新選取分鏡…"):t("更新提示词并重做视频","Update prompts & rerender","プロンプト更新と映像再生成","更新提示詞並重做影片")}</button></div></div>}
        {production.segments.map((segment,segmentPosition)=>{const isOpen=openSegmentId===segment.id;const outputRow=outputs?.segments.find(row=>row.segment_id===segment.id);const legacyUpgrade=!!outputRow?.legacy_upgrade;const needsUpdate=segment.status==="stale"||!!segment.stale_reasons?.length||legacyUpgrade;const isSelected=selectedSegmentSet.has(segment.id);const hasRender=!!outputRow?.candidates.length;const keyframes=segment.keyframe_asset_ids||[segment.image_asset_id].filter(Boolean) as string[];const effectiveWorkflowId=production.video_quality==="lora8"&&(segment.workflow_profile_id||"builtin")==="builtin"?"h3_ref8_lora_accel":segment.workflow_profile_id||"builtin";const segmentSummary=(segment.story||segment.action).replace(/\s+/g," ").trim();const updateSummary=segment.stale_reasons?.[0]||t("该分镜仍可使用旧视频，也可以升级到当前生成规则。","The old take remains usable, or update this clip to the current generation rules.","旧テイクは使用できますが、現在の生成ルールへ更新できます。","此分鏡仍可使用舊影片，也可以升級到目前生成規則。");return <article className={"segment-card "+(needsUpdate?"update-recommended":segment.status)+(isSelected?" batch-selected":"")+(isOpen?" expanded":" collapsed")} key={segment.id}>
          <header><label className="segment-select-control" title={t("选择本段进行批量更新","Select this clip for batch update","このクリップを一括更新に選択","選擇本段進行批量更新")}><input type="checkbox" checked={isSelected} onChange={()=>toggleSegmentSelection(segment.id)}/><span>{t("选择","Select","選択","選擇")}</span></label><div className="segment-number">{String(segment.index).padStart(2,"0")}</div>
            <div className="segment-heading"><input className="segment-title" value={segment.title} onChange={e=>updateSegment(segment.id,"title",e.target.value)}/>{!isOpen&&<small title={segmentSummary}>{segmentSummary||t("尚无剧情摘要","No story summary yet","物語要約はまだありません","尚無劇情摘要")}</small>}</div>
            <label className="duration"><input type="number" min={5} max={15} step={1} value={segment.duration}
              onChange={e=>updateSegment(segment.id,"duration",Math.max(5,Math.min(15,Number(e.target.value)||5)))}/><span>{t("秒","sec","秒","秒")}</span></label>
            <span className={"status "+(needsUpdate?"update-recommended":segment.status==="ready"&&!segment.video_prompt?.trim()?"missing-prompt":segment.status)}>{needsUpdate?t("建议更新 · 旧视频保留","Update suggested · old take kept","更新推奨・旧版保持","建議更新 · 舊影片保留"):segment.status==="ready"?(segment.video_prompt?.trim()?t("已准备","Ready","準備済み","已準備"):t("缺提示词","Prompt missing","プロンプト未生成","缺提示詞")):t("未准备","Not ready","未準備","未準備")}</span><div className="segment-row-tools">{!isOpen&&<div className="segment-quick-actions"><button disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void rebuildPrompt(segment,true)} title={t("重做本段提示词","Regenerate clip prompt","このプロンプトを再生成","重做本段提示詞")}><RefreshCw size={14}/>{t("提示词 "+segment.index,"Prompt "+segment.index,"プロンプト "+segment.index,"提示詞 "+segment.index)}</button><button disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void generateVideo(segment)} title={t("重做第 "+segment.index+" 段视频","Regenerate clip "+segment.index,"クリップ "+segment.index+" を再生成","重做第 "+segment.index+" 段影片")}><Play size={14}/>{t("视频 "+segment.index,"Video "+segment.index,"映像 "+segment.index,"影片 "+segment.index)}</button></div>}<div className="segment-structure-actions"><button className="icon" disabled={segmentPosition===0||production.task_state==="paused"||automationActive} onClick={()=>moveSegment(segment.id,-1)} title={t("上移片段","Move clip up","上へ移動","上移片段")}><ArrowUp size={15}/></button><button className="icon" disabled={segmentPosition===production.segments.length-1||production.task_state==="paused"||automationActive} onClick={()=>moveSegment(segment.id,1)} title={t("下移片段","Move clip down","下へ移動","下移片段")}><ArrowDown size={15}/></button><button className="icon danger" disabled={production.task_state==="paused"||automationActive} onClick={()=>deleteSegment(segment)} title={t("删除片段","Delete clip","クリップを削除","刪除片段")}><Trash2 size={15}/></button><button className="segment-toggle icon" onClick={()=>setOpenSegmentId(isOpen?null:segment.id)} title={isOpen?t("收起分镜","Collapse clip","クリップを閉じる","收起分鏡"):t("编辑分镜","Edit clip","クリップを編集","編輯分鏡")}>{isOpen?<ChevronUp size={18}/>:<ChevronDown size={18}/>}</button></div></div></header>
          {!isOpen&&needsUpdate&&<p className="segment-update-summary" title={updateSummary}><strong>{t("更新原因：","Why: ","更新理由：","更新原因：")}</strong>{updateSummary}</p>}
          {isOpen&&<><p className="duration-reason">{segment.duration_reason}</p>
          {production.auto_continue_previous&&segment.index>1&&<div className="segment-card-selection"><strong>{t("上一段衔接","Previous clip link","前クリップとの接続","上一段銜接")}</strong><label><input type="checkbox" checked={segment.continue_previous!==false} onChange={e=>updateSegment(segment.id,"continue_previous",e.target.checked)}/> {t("使用上一段结尾的动作与声音","Carry preceding motion and audio","前の動きと音声を引き継ぐ","使用上一段結尾的動作與聲音")}</label><em>{t("换场或时间跳转时取消；此段将重新开镜。更改后需重做本段视频。","Uncheck for a location or time cut. This clip starts fresh; regenerate its video after changing.","場所や時間が飛ぶ場合はオフにします。このクリップは新しいショットになり、変更後は映像の再生成が必要です。","換場或時間跳轉時取消；此段會重新開鏡。更改後需重做本段影片。")}</em></div>}
          <div className={segment.card_selection_source==="local_ai"?"segment-card-selection ai":"segment-card-selection"}>
            <strong>{segment.card_selection_source==="local_ai"?t("本地 LLM 已选卡","Local LLM card selection","ローカルLLMのカード選択","本地 LLM 已選卡"):t("本地规则选卡","Local rule selection","ローカル規則による選択","本地規則選卡")}</strong>
            {segment.card_selection&&Object.entries(segment.card_selection).some(([,names])=>names.length)?
              <div>{(Object.entries(segment.card_selection) as [SelectableCardKind,string[]][]).flatMap(([kind,names])=>names.map(name=><span key={kind+name}>{selectionLabels[kind]} · {name}</span>))}</div>:
              <em>{t("本段没有指定额外资产卡；准备工程时会按分镜内容安全匹配。","No extra card is specified; safe matching is applied when the project is prepared.","追加カードの指定はありません。プロジェクト準備時に安全な照合を行います。","本段沒有指定額外資產卡；準備專案時會按分鏡內容安全匹配。")}</em>}
          </div>
          <div className="segment-device-view"><div><strong>{t("设备镜头模式","Device shot mode","デバイス撮影モード","裝置鏡頭模式")}</strong><small>{t("仅控制手机、平板、监视器和远程通话的空间朝向；默认自动。手动更改后需要重建本段提示词和视频。","Controls the spatial view of phones, tablets, monitors and remote calls only. Auto is the default; after a manual change, rebuild this clip's prompt and video.","スマートフォン・タブレット・モニター・遠隔通話の画面方向だけを制御します。通常は自動です。手動変更後はこのクリップのプロンプトと映像を再生成してください。","僅控制手機、平板、螢幕和遠端通話的空間朝向；預設自動。手動變更後需要重建本段提示詞和影片。")}</small></div><select value={segment.device_view||"auto"} onChange={e=>updateSegment(segment.id,"device_view",e.target.value as DeviceViewMode)}>
            <option value="auto">{t("自动判断（推荐）","Auto (recommended)","自動判定（推奨）","自動判斷（推薦）")}</option>
            <option value="performance">{t("人物反应 · 屏幕背向观众","Performance · screen faces away","人物の反応・画面は観客に見せない","人物反應 · 螢幕背向觀眾")}</option>
            <option value="screen">{t("屏幕特写 · 过肩/插入镜头","Screen view · over-shoulder/insert","画面アップ・肩越し／インサート","螢幕特寫 · 過肩／插入鏡頭")}</option>
            <option value="front_camera">{t("前置摄像头 · 手机视角","Front camera · phone POV","前面カメラ・スマホ視点","前置攝影機 · 手機視角")}</option>
            <option value="phone_to_ear">{t("贴耳通话 · 屏幕隐藏","Phone to ear · screen hidden","耳元通話・画面を隠す","貼耳通話 · 螢幕隱藏")}</option>
            <option value="remote_panel">{t("远程分屏 · 双方独立空间","Remote split · separate locations","遠隔分割・別々の空間","遠端分割 · 雙方獨立空間")}</option>
          </select></div>
          <div className="production-grid"><label>{t("场景地点","Setting","場所","場景地點")}<input value={segment.setting} onChange={e=>updateSegment(segment.id,"setting",e.target.value)}/></label>
            <label>{t("结束画面 / 衔接状态","Ending frame / continuity state","終了画面 / 継続状態","結束畫面 / 銜接狀態")}<input value={segment.ending} onChange={e=>updateSegment(segment.id,"ending",e.target.value)}/></label></div>
          <label>{t("本段故事事实","Story facts for this clip","このクリップの物語上の事実","本段故事事實")}<textarea rows={3} value={segment.story} onChange={e=>updateSegment(segment.id,"story",e.target.value)}/></label>
          <label>{t("可见动作","Visible action","画面に見える動作","可見動作")}<textarea rows={4} value={segment.action} onChange={e=>updateSegment(segment.id,"action",e.target.value)}/></label>
          <section className={segment.preflight_issues?.some(row=>row.severity==="error")?"segment-contract error":segment.preflight_issues?.length?"segment-contract warning":"segment-contract"}>
            <div className="segment-contract-head"><div><strong>{t("镜头质量预检 · 剧本与剪辑契约","Shot preflight · source & edit contract","ショット事前確認・原文と編集契約","鏡頭品質預檢 · 劇本與剪輯契約")}</strong><span>{t("统一检查漏剧情、对白、角色空间、动作密度、机位、剪辑关系与连续性；真实冲突阻止生成，复杂度建议不会中断流程。","One check covers story/dialogue coverage, character planes, action density, camera, edits and continuity. Contradictions block; complexity advice never interrupts the queue.","物語・台詞・人物空間・動作密度・カメラ・編集・連続性を一括確認します。矛盾は停止し、複雑度の助言だけでは中断しません。","統一檢查漏劇情、對白、角色空間、動作密度、機位、剪輯關係與連續性；真實衝突阻止生成，複雜度建議不會中斷流程。")}</span></div><em>{segment.preflight_issues?.some(row=>row.severity==="error")?t("需要修正","Fix required","修正が必要","需要修正"):segment.preflight_issues?.length?t("生成后重点检查","Review after render","生成後に重点確認","生成後重點檢查"):t("检查通过","Passed","確認済み","檢查通過")}</em></div>
            <div className="segment-contract-grid"><span><b>{t("原文绑定","Source binding","原文紐付け","原文綁定")}</b>{segment.source_refs?.scene_ids.length||0} {t("场","scenes","場面","場")} · {segment.source_refs?.paragraph_ids.length||0} {t("段","rows","行","段")} · {segment.source_refs?.dialogue_ids.length||0} {t("句对白","lines","台詞","句對白")} · {segment.source_refs?.event_ids.length||0} {t("个事件","events","出来事","個事件")}</span><span><b>{t("镜头职责 / 景别","Shot role / size","役割 / サイズ","鏡頭職責 / 景別")}</b>{segment.shot_contract?.role||"master"} · {segment.shot_contract?.shot_size||"medium"}</span><span><b>{t("剪辑关系 / 原因","Edit relation / reason","編集関係 / 理由","剪輯關係 / 原因")}</b>{segment.shot_contract?.relation_previous||"hard_cut"} · {segment.shot_contract?.edit_reason||"continuity"}</span><span><b>{t("摄影机轴线","Camera axis","カメラ軸","攝影機軸線")}</b>{segment.shot_contract?.camera_axis||t("未额外指定","not additionally specified","追加指定なし","未額外指定")}</span></div>
            {(segment.preflight_issues||[]).map((issue,index)=><div className={issue.suggestion?"preflight-advice":"preflight-message"} key={issue.code+index}><p className={issue.severity}>{issue.message}</p>{issue.suggestion&&<span>{t("建议：","Suggestion: ","提案：","建議：")}{issue.suggestion}</span>}</div>)}
          </section>
          <div className="dialogue-head"><strong>{t("精确对白","Exact dialogue","正確な台詞","精確對白")}</strong><button onClick={()=>addDialogue(segment.id)}><Plus size={15}/> {t("添加","Add","追加","新增")}</button></div>
          {segment.dialogue.map((line,i)=><div className="dialogue-row" key={i}>
            <input value={line.speaker} onChange={e=>updateDialogue(segment.id,i,"speaker",e.target.value)} placeholder={t("说话人","Speaker","話者","說話人")}/>
            <input value={line.text} onChange={e=>updateDialogue(segment.id,i,"text",e.target.value)} placeholder={t("逐字对白","Exact words","台詞原文","逐字對白")}/>
            <input value={line.language} onChange={e=>updateDialogue(segment.id,i,"language",e.target.value)} placeholder={t("语言","Language","言語","語言")}/>
            <label className="check"><input type="checkbox" checked={line.voiceover} onChange={e=>updateDialogue(segment.id,i,"voiceover",e.target.checked)}/>{t("画外音","Voiceover","画外音","畫外音")}</label>
            <button className="icon" onClick={()=>removeDialogue(segment.id,i)} aria-label={t("删除对白","Delete dialogue","台詞を削除","刪除對白")}><Trash2 size={16}/></button>
          </div>)}
          <section className="segment-keyframes"><div><strong><ImagePlus size={17}/>{t("本段专属关键帧","Clip-only keyframes","クリップ専用キーフレーム","本段專屬關鍵影格")}</strong><span>{keyframes.length}/12 · {t("只供本段规划，不进入共享卡库","this clip only; not the shared library","このクリップ専用・共有カード庫には追加しません","只供本段規劃，不進入共享卡庫")}</span></div>
            <label>{t("本地关键帧提示词","Local keyframe prompt","ローカルキーフレーム用プロンプト","本地關鍵影格提示詞")}<textarea rows={3} value={segment.image_prompt} onChange={e=>updateSegment(segment.id,"image_prompt",e.target.value)}/></label>
            {!!keyframes.length&&<div className="segment-keyframe-grid">{keyframes.map((assetId,index)=><div key={assetId}><img src={"/api/assets/"+assetId+"/thumbnail"} alt={t("片段关键帧 ","Clip keyframe ","クリップのキーフレーム ","片段關鍵影格 ")+(index+1)}/><button className="icon" onClick={()=>void removeSegmentKeyframe(segment,assetId)} title={t("从本段移除","Remove from this clip","このクリップから外す","從本段移除")}><X size={14}/></button></div>)}</div>}
            <div className="segment-keyframe-actions"><label className="production-upload-button"><Upload size={16}/>{t("上传本段其它关键帧","Upload another clip keyframe","別の専用キーフレームを追加","上傳本段其他關鍵影格")}<input type="file" hidden disabled={production.task_state==="paused"||keyframes.length>=12} accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" onChange={e=>{const file=e.target.files?.[0];if(file)void uploadSegmentKeyframe(segment,file);e.currentTarget.value=""}}/></label><select value={imageModel} onChange={e=>setImageModel(e.target.value)} disabled={!models.length}>
              {!models.length&&<option>{t("未检测到本地生图模型","No local image model detected","ローカル画像モデルが見つかりません","未偵測到本地生圖模型")}</option>}{models.map(m=><option key={m}>{m}</option>)}</select>
              <button disabled={production.task_state==="paused"||keyframes.length>=12||!models.length||!segment.image_prompt.trim()} onClick={()=>void generateImage(segment)}><ImagePlus size={17}/> {t("本地生成关键帧","Generate keyframe locally","ローカルでキーフレーム生成","本地生成關鍵影格")}</button></div>
          </section>
          <section className="segment-prompt-workspace"><div className="segment-workspace-head"><div><strong><Sparkles size={17}/>{t("本段视频提示词","Clip video prompt","クリップ映像プロンプト","本段影片提示詞")}</strong><span>{t("先修改要求，再由本地 LLM 或编译器安全重建；最终文本与 H3 工程始终保持一致。","Edit the revision request, then safely rebuild with the local LLM or compiler. The final text stays in sync with the H3 project.","修正指示を編集し、ローカルLLMまたはコンパイラで安全に再構築します。最終テキストはH3プロジェクトと常に同期します。","先修改要求，再由本地 LLM 或編譯器安全重建；最終文字與 H3 專案始終保持一致。")}</span></div><em>{segment.video_prompt_source==="local_ai"?t("本地 LLM 生成","Local LLM","ローカルLLM","本地 LLM 生成"):segment.video_prompt?t("结构化编译","Structured compile","構造化コンパイル","結構化編譯"):t("尚未生成","Not built","未生成","尚未生成")}</em></div>
            <div className={"prompt-quality-gate "+(production.auto_prompt_repair!==true?"unreviewed":segment.prompt_quality?.status||"unreviewed")}><div><strong>{production.auto_prompt_repair!==true?t("提示词快速模式","Prompt fast mode","プロンプト高速モード","提示詞快速模式"):t("生成前提示词质检","Pre-render prompt quality","生成前プロンプト検査","生成前提示詞質檢")}</strong><span>{production.auto_prompt_repair!==true?t("本项目已关闭自动检查与修复；提示词只生成一次，通过基本格式校验后即可提交 ComfyUI。","Automatic review and repair are off for this project. The prompt is generated once and may be submitted to ComfyUI after basic format validation.","このプロジェクトでは自動検査と修正がオフです。プロンプトは1回だけ生成し、基本形式の確認後にComfyUIへ送信できます。","本專案已關閉自動檢查與修復；提示詞只生成一次，通過基本格式校驗後即可提交 ComfyUI。"):segment.prompt_quality?.status==="passed"?t("已核对剧情、对白、角色空间、镜头、声线原文和最终音频锁；允许提交 ComfyUI。","Story, dialogue, cast planes, camera, verbatim voices and the final audio lock passed; ComfyUI submission is allowed.","物語・台詞・人物空間・カメラ・音声カード原文・最終音声ロックを確認済み。ComfyUIへ送信できます。","已核對劇情、對白、角色空間、鏡頭、聲線原文和最終音訊鎖；允許提交 ComfyUI。"):(segment.prompt_quality?.status==="failed"?t("提示词尚未通过，视频生成已被阻止。","The prompt has not passed; video submission is blocked.","プロンプトが不合格のため、映像生成を停止しました。","提示詞尚未通過，影片生成已被阻止。"):t("生成或重建提示词时会自动检查；可安全修复的问题最多自动重写两轮。","The prompt is checked when built; safe defects may be rewritten automatically up to two times.","生成・再構築時に自動検査し、安全に修正できる問題は最大2回まで自動で書き直します。","生成或重建提示詞時會自動檢查；可安全修復的問題最多自動重寫兩輪。"))}</span></div><em>{production.auto_prompt_repair!==true?t("快速生成","Fast","高速生成","快速生成"):segment.prompt_quality?.status==="passed"?(segment.prompt_quality.attempts?t("自动修复 "+segment.prompt_quality.attempts+" 轮后通过","Passed after "+segment.prompt_quality.attempts+" automatic repair(s)",segment.prompt_quality.attempts+" 回の自動修正後に合格","自動修復 "+segment.prompt_quality.attempts+" 輪後通過"):t("检查通过","Passed","合格","檢查通過")):segment.prompt_quality?.status==="failed"?t("需要人工处理","Needs attention","要確認","需要人工處理"):t("等待生成","Pending","生成待ち","等待生成")}</em>{production.auto_prompt_repair===true&&!!segment.prompt_quality?.repairs?.length&&<details><summary>{t("查看自动修复记录","Automatic repair history","自動修正履歴","查看自動修復記錄")}</summary>{segment.prompt_quality.repairs.map((message,index)=><p key={index}>{message}</p>)}</details>}{production.auto_prompt_repair===true&&!!segment.prompt_quality?.issues?.length&&<div>{segment.prompt_quality.issues.map((issue,index)=><p key={issue.code+index}>{issue.message}</p>)}</div>}</div>
            <label>{t("本段 ComfyUI 视频工作流","ComfyUI video workflow for this clip","このクリップのComfyUI映像ワークフロー","本段 ComfyUI 影片工作流")}<select value={effectiveWorkflowId} onChange={e=>updateSegment(segment.id,"workflow_profile_id",e.target.value)}>
              {!videoWorkflows.some(workflow=>workflow.id===effectiveWorkflowId)&&<option value={effectiveWorkflowId}>{t("原工作流已被删除，请重新选择","Previous workflow is missing; choose another","以前のワークフローがありません。選び直してください","原工作流已被刪除，請重新選擇")}</option>}
              {videoWorkflows.map(workflow=><option key={workflow.id} value={workflow.id} disabled={!workflow.modes.includes(production.source_mode||"ref2va")||(production.video_quality==="lora8"&&workflow.id==="builtin")}>{workflow.id==="h3_ref8_lora_accel"?t("8步 LoRA 加速","8-step LoRA acceleration","8ステップLoRA加速","8步 LoRA 加速"):workflow.name}{workflow.modes.includes(production.source_mode||"ref2va")?"":t(" · 不支持当前输入模式"," · incompatible mode","・現在の入力モード非対応"," · 不支援目前輸入模式")}</option>)}</select><small>{t("每段可独立选择。更换后会标记工程需重建；内置流程始终保留。","Choose independently per clip. Changing it marks the H3 project for rebuild; the built-in workflow is always retained.","クリップごとに選択できます。変更後はH3プロジェクトの再構築が必要になり、内蔵フローは常に残ります。","每段可獨立選擇。更換後會標記專案需重建；內置流程始終保留。")}</small></label>
            <label>{t("视频提示词修改要求","Video prompt revision request","映像プロンプトの修正指示","影片提示詞修改要求")}<textarea rows={3} value={segment.prompt_direction||""} onChange={e=>updateSegment(segment.id,"prompt_direction",e.target.value)} placeholder={t("例如：镜头保持稳定，先给女生反应，再让男生把书递过去；不要新增对白。","Example: keep the camera steady, show her reaction first, then let him pass the book; add no dialogue.","例：カメラを安定させ、先に彼女の反応、その後で彼が本を渡す。台詞は追加しない。","例如：鏡頭保持穩定，先給女生反應，再讓男生把書遞過去；不要新增對白。")}/></label>
            {segment.video_prompt?<label>{t("最终 H3 视频提示词（同步预览）","Final H3 video prompt · synced preview","最終H3映像プロンプト・同期プレビュー","最終 H3 影片提示詞（同步預覽）")}<textarea className="compiled-prompt-preview" rows={7} readOnly value={segment.video_prompt}/></label>:<p className="segment-prompt-empty">{t("H3 工程已经建立，但本段尚未生成视频提示词。点击下方“生成视频提示词”即可补齐。","The H3 project exists, but this clip has no video prompt yet. Use Generate video prompt below to build it.","H3プロジェクトはありますが、このクリップの映像プロンプトは未生成です。下の「映像プロンプトを生成」で作成できます。","H3 專案已建立，但本段尚未生成影片提示詞。點擊下方「生成影片提示詞」即可補齊。")}</p>}
            <div className="segment-prompt-actions"><button className="primary" disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void rebuildPrompt(segment,true)}><Sparkles size={16}/>{segment.video_prompt?t("重新生成本段提示词","Regenerate this clip prompt","このプロンプトを再生成","重新生成本段提示詞"):t("生成视频提示词","Generate video prompt","映像プロンプトを生成","生成影片提示詞")}</button><button disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void rebuildPrompt(segment,false)}><RefreshCw size={16}/>{t("不用 AI 重建","Rebuild without AI","AIなしで再構築","不用 AI 重建")}</button><span><Clock3 size={14}/>{t("提示词","Prompt","プロンプト","提示詞")} {formatSeconds(segment.prompt_seconds)} · H3 {formatSeconds(segment.prepare_seconds)}</span></div>
          </section>
          <footer><button disabled={production.task_state==="paused"} onClick={()=>addSegment(segmentPosition)}><Plus size={17}/>{t("在后面插入片段","Insert clip after","後ろにクリップを挿入","在後面插入片段")}</button><button disabled={production.task_state==="paused"&&!segment.project_id} onClick={()=>void prepareOne(segment,true)}><Clapperboard size={17}/>{segment.project_id?t("更新并打开 H3","Update and open H3","H3を更新して開く","更新並開啟 H3"):t("创建并打开 H3","Create and open H3","H3を作成して開く","建立並開啟 H3")}</button>
            <button disabled={production.task_state==="paused"} onClick={()=>void prepareOne(segment,false)}><Save size={17}/> {t("只准备工程","Prepare only","準備のみ","只準備專案")}</button>
            <button className="primary" disabled={production.task_state==="paused"||!!busy||automationActive||(outputs?.active_jobs||0)>0} onClick={()=>void generateVideo(segment)}><Play size={17}/>{hasRender?t("重新生成第 "+segment.index+" 段视频","Regenerate clip "+segment.index,"クリップ "+segment.index+" を再生成","重新生成第 "+segment.index+" 段影片"):t("生成第 "+segment.index+" 段视频","Generate clip "+segment.index,"クリップ "+segment.index+" を生成","生成第 "+segment.index+" 段影片")}</button></footer>
          {!!segment.stale_reasons?.length&&<p className={legacyUpgrade?"stale-note legacy-upgrade-note":"stale-note"}>{legacyUpgrade?t("旧视频与旧成片仍可使用；以下内容只说明当前 H3 工程尚未升级：","The existing video and film remain usable. The following only explains why the current H3 project has not been upgraded: ","既存の映像と完成版は引き続き使用できます。以下は現在のH3プロジェクトが未更新である理由だけを示します：","舊影片與舊成片仍可使用；以下內容只說明目前 H3 專案尚未升級：")+segment.stale_reasons.join("；"):segment.stale_reasons.join("；")}</p>}</>}
        </article>})}
      </section>
      <section className="production-results card" id="production-video-overview" hidden={productionPage!=="output"}>
        <div className="section-title production-results-head"><div><span className="eyebrow">{t("项目视频一览","PROJECT VIDEO OVERVIEW","作品映像一覧","專案影片一覽")}</span><h2><Video size={20}/> {t("项目视频一览与输出","Project videos and output","プロジェクト映像と出力","專案影片一覽與輸出")}</h2>
          <p>{t("每个分镜默认采用最新成功版本，也可手动指定。采用版本齐全后，后台按分镜顺序自动合并初版；后续批准的修复会生成更新版成片。","Each clip adopts its latest successful take by default, or you can choose one manually. Once every adopted take is ready, the background worker assembles the initial cut in storyboard order; approved repairs create an updated cut.","各クリップは最新の成功テイクを既定で採用し、手動選択も可能です。全採用テイクが揃うとバックグラウンドで初版を絵コンテ順に自動結合し、承認した修正後は更新版を作成します。","每個分鏡預設採用最新成功版本，也可手動指定。採用版本齊全後，背景按分鏡順序自動合併初版；後續批准的修復會生成更新版成片。")}</p></div>
          <div className="production-result-actions"><span className="auto-merge-status">{t("先合并初版 · 修复后自动更新","Initial cut first · auto-update after repairs","初版を先に結合・修正後に自動更新","先合併初版 · 修復後自動更新")}</span>
            <button onClick={()=>void refreshOutputs()} disabled={outputsLoading}><RefreshCw className={outputsLoading?"spin":""} size={16}/>{t("刷新结果","Refresh results","結果を更新","重新整理結果")}</button>
            <button className="primary" disabled={production.task_state==="paused"||!outputs?.all_ready||!outputs?.quality_ready||merging} onClick={()=>void buildFilm(false)}><Film size={17}/>{merging?t("正在合片…","Assembling…","結合中…","正在合片…"):outputs?.manual_quality_pending_count?t("合并初版成片","Assemble initial cut","初版を結合","合併初版成片"):t("合并质检后成片","Assemble reviewed cut","検査後の映像を結合","合併質檢後成片")}</button></div></div>
        {!outputs?<div className="production-output-empty">{t("正在读取本项目的视频结果…","Reading this production's video results…","この制作の映像結果を読み込み中…","正在讀取本專案的影片結果…")}</div>:<>
          <div className="production-output-summary"><strong>{outputs.ready_count}/{outputs.segment_count}</strong><span>{t("个分镜已有采用版本","clips have adopted takes","クリップに採用テイクあり","個分鏡已有採用版本")}</span><strong>{outputs.estimated_seconds}s</strong><span>{t("预计成片时长（已扣续写重叠）","estimated film length after continuation overlap","継続重複を除いた推定尺","預計成片時長（已扣續寫重疊）")}</span>{outputs.manual_quality_pending_count>0&&<><strong>{outputs.manual_quality_pending_count}</strong><span>{t("个采用版本可按需 AI 质检","adopted takes available for optional AI QC","件の採用テイクを必要時AI検査可","個採用版本可按需 AI 質檢")}</span></>}{outputs.active_jobs>0&&<><strong>{outputs.active_jobs}</strong><span>{t("个视频任务正在处理","video job in progress","件の映像処理中","個影片任務正在處理")}</span></>}{outputs.uncertain_jobs>0&&<><strong>{outputs.uncertain_jobs}</strong><span>{t("个中断任务等待核对","interrupted job awaiting a check","件の中断タスクを確認待ち","個中斷任務等待核對")}</span></>}</div>
          <section className={"production-output-rebuild-batch"+(selectedSegmentIds.length?" has-selection":"")}>
            <div><span className="eyebrow">{t("统一片段选择","SHARED CLIP SELECTION","共通クリップ選択","統一片段選擇")}</span><strong>{t("选中多个分镜，更新提示词并重做视频","Select clips, update prompts and rerender","複数クリップを選択してプロンプト更新・映像再生成","選取多個分鏡，更新提示詞並重做影片")}</strong><p>{t("下方勾选与“按需视频质检”共用同一批片段。这里只处理选中分镜，不重新规划剧本；旧提示词、旧视频和现有成片都会保留。","The rows below and Optional video QC share the same clip selection. Only selected clips are rebuilt here; the storyboard is not replanned, and existing prompts, takes and films are preserved.","下の行と任意の映像検査は同じクリップ選択を共有します。ここでは選択クリップだけを再生成し、絵コンテは再計画せず、旧プロンプト・テイク・完成版も保持します。","下方勾選與「按需影片質檢」共用同一批片段。此處只處理選取分鏡，不重新規劃劇本；舊提示詞、舊影片和現有成片都會保留。")}</p></div>
            <div className="production-output-rebuild-count"><b>{selectedSegmentIds.length}</b><span>/ {outputSegmentIds.length} {t("已选","selected","選択済み","已選")}</span></div>
            <div className="production-output-rebuild-actions"><label><input type="checkbox" checked={allOutputSegmentsSelected} disabled={!outputSegmentIds.length||!!busy||automationActive||outputs.active_jobs>0} onChange={selectAllOutputSegments}/><span>{allOutputSegmentsSelected?t("取消全选","Deselect all","全選択を解除","取消全選"):t("全选全部 "+outputSegmentIds.length+" 段","Select all "+outputSegmentIds.length,"全 "+outputSegmentIds.length+" 件を選択","全選全部 "+outputSegmentIds.length+" 段")}</span></label><button disabled={!selectedSegmentIds.length||!!busy} onClick={()=>{setSelectedSegmentIds([]);setSelectedQualityRunIds([]);}}><X size={15}/>{t("清除选择","Clear","選択解除","清除選擇")}</button><button className="primary" disabled={!selectedSegmentIds.length||production.task_state==="paused"||!!busy||automationActive||outputs.active_jobs>0} onClick={()=>void regenerateSelectedSegments()}>{bulkAction==="selected"?<LoaderCircle className="spin" size={16}/>:<RefreshCw size={16}/>} {bulkAction==="selected"?t("正在依次重做…","Rerendering selection…","選択分を再生成中…","正在依序重做…"):t("更新提示词并重做视频 "+selectedSegmentIds.length,"Update prompts & rerender "+selectedSegmentIds.length,"プロンプト更新・映像再生成 "+selectedSegmentIds.length,"更新提示詞並重做影片 "+selectedSegmentIds.length)}</button></div>
          </section>
          {!!manualQualityTargets.length&&<section className={"production-quality-batch"+(selectedQualityRunIds.length?" has-selection":"")}>
          <div><span className="eyebrow">{t("按需视频质检","OPTIONAL VIDEO QC","任意の映像品質検査","按需影片質檢")}</span><strong>{t("看完初版后按需质检与修复","Optional QC and repair after the initial cut","初版確認後に必要な検査と修正","看完初版後按需質檢與修復")}</strong><p>{t("默认流程到初版合片即完成。只有觉得某些镜头不满意时，才选择单个或多个版本启动 AI 质检；质检本身不会改提示词或重做，不合格后由你决定人工放行或批准自动修复重做。","The default flow ends with the initial cut. Only when a shot looks unsatisfactory, select one or more takes to start AI QC. Review alone never changes prompts or rerenders; after a rejection, you decide whether to accept it or approve an automatic repair rerender.","既定フローは初版結合で完了します。不満なショットだけ選んでAI検査を開始してください。検査だけではプロンプト変更や再生成を行わず、不合格後に手動承認または自動修正再生成の承認を選べます。","預設流程到初版合片即完成。只有覺得某些鏡頭不滿意時，才選擇單個或多個版本啟動 AI 質檢；質檢本身不會修改提示詞或重做，不合格後由你決定人工放行或批准自動修復重做。")}</p></div>
            <div className="production-quality-batch-count"><b>{selectedQualityRunIds.length}</b><span>/ {manualQualityTargets.length} {t("已选","selected","選択済み","已選")}</span></div>
            <div className="production-quality-batch-actions"><label className="production-quality-select-all"><input type="checkbox" checked={manualQualityTargets.every(item=>selectedSegmentSet.has(item.segment_id))} disabled={!!busy||automationActive||legacyReviewRunning||outputs.active_jobs>0} onChange={e=>setSelectedSegmentIds(e.target.checked?manualQualityTargets.map(item=>item.segment_id):[])}/><span>{t("全选待质检 "+manualQualityTargets.length,"Select all for QC "+manualQualityTargets.length,"検査対象を全選択 "+manualQualityTargets.length,"全選待質檢 "+manualQualityTargets.length)}</span></label><button disabled={!selectedSegmentIds.length||!!busy} onClick={()=>{setSelectedSegmentIds([]);setSelectedQualityRunIds([]);}}><X size={15}/>{t("清除选择","Clear","選択解除","清除選擇")}</button><button className="primary" disabled={!selectedQualityRunIds.length||production.task_state==="paused"||!!busy||automationActive||legacyReviewRunning||outputs.active_jobs>0} onClick={()=>void rereviewSelectedQuality()}><RefreshCw size={16}/>{legacyReviewRunning?t("后台 AI 质检中…","AI review running…","AI検査中…","背景 AI 質檢中…"):t("AI 质检选中 "+selectedQualityRunIds.length,"AI review selected "+selectedQualityRunIds.length,"選択した "+selectedQualityRunIds.length+" 件をAI検査","AI 質檢選中 "+selectedQualityRunIds.length)}</button><button disabled={!selectedQualityAcceptanceCount||production.task_state==="paused"||!!busy||automationActive||legacyReviewRunning||outputs.active_jobs>0} onClick={()=>void acceptSelectedQualityOverrides()}><Check size={16}/>{t("人工放行不合格 "+selectedQualityAcceptanceCount,"Accept rejected "+selectedQualityAcceptanceCount,"不合格を手動承認 "+selectedQualityAcceptanceCount,"人工放行不合格 "+selectedQualityAcceptanceCount)}</button></div>
          </section>}
          <div className="production-output-list">{outputs.segments.map(row=>{
            const readyTakes=row.candidates.filter(job=>job.status==="succeeded"&&job.video_url);
            const selected=row.selected;
            const qualityTake=readyTakes.find(job=>job.quality_review?.status==="failed"&&!job.quality_review?.accepted)||selected;
            const previewTake=productionOutputPreviewTake(row);
            const previewIsRejected=!!previewTake&&!selected&&previewTake.quality_review?.status==="failed"&&!previewTake.quality_review.accepted;
            const previewBadge=selected||!previewTake ? "" : previewIsRejected
              ? t("仅供质检 · 未采用","QC preview · not adopted","品質確認用・未採用","僅供質檢 · 未採用")
              : t("历史版本 · 未采用","Previous take · not adopted","履歴テイク・未採用","歷史版本 · 未採用");
            const previewLabel=selected ? t("采用版本","Adopted take","採用テイク","採用版本") : previewBadge;
            const quality=qualityTake?.quality_review;
            const qualitySelectable=!!qualityTake&&(!quality?.status||["legacy","unreviewed","pending","manual_review","failed"].includes(quality.status))&&!(quality?.status==="failed"&&quality.accepted);
            const qualitySelected=qualitySelectable&&selectedQualityRunSet.has(qualityTake!.id);
            const rebuildSelected=selectedSegmentSet.has(row.segment_id);
            const activeJob=row.candidates.find(job=>["preparing","queued","running","uncertain"].includes(job.status));
            const isUncertain=activeJob?.status==="uncertain";
            const segment=production.segments.find(item=>item.id===row.segment_id);
            const preceding=outputs.segments[row.index-2]?.selected;
            return <React.Fragment key={row.segment_id}>
            {row.boundary&&<section className={"continuity-review "+row.boundary.status}>
              <div className="continuity-review-head"><div><span className="eyebrow">{t("剪辑连续性检查","CUT CONTINUITY REVIEW","カット連続性確認","剪輯連續性檢查")}</span><strong>{t("剪辑工作台 · 上一段末帧 / 下一段首帧","Edit bench · previous last / next first","編集台・前の最終 / 次の開始","剪輯工作台 · 上一段末幀／下一段首幀")}</strong><small>{row.boundary.frames_ready?t("来自当前采用视频的实际帧","Actual frames from the currently adopted takes","現在の採用テイクの実フレーム","來自目前採用影片的實際影格"):t("正在后台提取首尾帧…","Extracting boundary frames in the background…","境界フレームを抽出中…","正在背景擷取首尾影格…")}</small></div><em>{row.boundary.status==="error"?t("连续性冲突","Continuity conflict","連続性の衝突","連續性衝突"):row.boundary.status==="warning"?t("建议复核","Review advised","確認推奨","建議複核"):t("未检测到基础帧差异","No basic frame difference detected","基本的なフレーム差なし","未偵測到基礎影格差異")}</em></div>
              <div className="continuity-review-body">
                <div className="continuity-review-visuals">
                  <div className="continuity-frame-pair"><figure><img src={row.boundary.previous_last_url} alt={t("上一段最后一帧","Previous last frame","前クリップの最終フレーム","上一段最後一影格")}/><figcaption><b>{String(Math.max(1,row.index-1)).padStart(2,"0")}</b><span>{t("上一段末帧","Previous out frame","前の最終フレーム","上一段末幀")}</span></figcaption></figure><span>→</span><figure><img src={row.boundary.next_first_url} alt={t("下一段第一帧","Next first frame","次クリップの開始フレーム","下一段第一影格")}/><figcaption><b>{String(row.index).padStart(2,"0")}</b><span>{t("下一段首帧","Next in frame","次の開始フレーム","下一段首幀")}</span></figcaption></figure></div>
                  <details className="continuity-middle-frames"><summary>{t("查看中间代表帧","Show representative middle frames","中間代表フレームを見る","查看中間代表影格")}</summary><div><img src={row.boundary.previous_middle_url} alt=""/><img src={row.boundary.next_middle_url} alt=""/></div></details>
                </div>
                <aside className="continuity-review-panel">
                  <div className="continuity-review-facts"><span className="cast-fact"><b>{t("计划角色","Planned cast","計画人物","計畫角色")}</b>{row.boundary.planned_cast.previous_end.join(", ")||t("无","none","なし","無")} <i>→</i> {row.boundary.planned_cast.next_start.join(", ")||t("无","none","なし","無")}</span>{row.boundary.metrics.brightness_delta!=null&&<span><b>{t("亮度差","Brightness","明るさ差","亮度差")}</b>{Math.round(row.boundary.metrics.brightness_delta)}</span>}{row.boundary.metrics.temperature_delta!=null&&<span><b>{t("色温差","Temperature","色温差","色溫差")}</b>{Math.round(row.boundary.metrics.temperature_delta)}</span>}</div>
                  {!!row.boundary.issues.length?<div className="continuity-review-issues">{row.boundary.issues.slice(0,6).map((issue,index)=><p className={issue.severity} key={issue.code+index}>{issue.message}</p>)}</div>:<p className="continuity-review-clear"><Check size={14}/>{t("基础帧差异检查通过（角色身份未人工确认）","Basic frame-difference check passed (character identity not human-confirmed)","基本フレーム差チェック合格（人物同一性は未確認）","基礎影格差異檢查通過（角色身分未人工確認）")}</p>}
                  <div className="continuity-review-actions"><button onClick={()=>void boundaryAction(row,"save")} disabled={production.task_state==="paused"||!!busy}><Save size={14}/>{t("保存连续性帧","Save continuity frame","連続性フレームを保存","儲存連續性影格")}</button><button className="primary" onClick={()=>void boundaryAction(row,"use_next")} disabled={production.task_state==="paused"||!!busy||!preceding?.can_continue} title={!preceding?.can_continue?t("上一段没有已验证的 MMH3 状态；先保存帧复核，或开启自动续接后重做上一段。","The preceding take has no verified MMH3 state. Save its frame for review, or rerender it with automatic continuation enabled.","前のテイクに検証済みMMH3状態がありません。フレームを保存して確認するか、自動継続を有効にして前のクリップを再生成してください。","上一段沒有已驗證的 MMH3 狀態；先儲存影格複核，或開啟自動續接後重做上一段。") : ""}><Play size={14}/>{t("用于下一镜头","Use for next shot","次ショットに使用","用於下一鏡頭")}</button><button onClick={()=>void boundaryAction(row,"hard_cut")} disabled={production.task_state==="paused"||!!busy}><X size={14}/>{t("改为普通硬切","Use a hard cut","通常のハードカット","改為普通硬切")}</button></div>
                </aside>
              </div>
            </section>}
            <article className={(selected?"production-output-row ready":"production-output-row")+(previewIsRejected?" review-only":"")+(qualitySelected?" quality-selected":"")+(rebuildSelected?" rebuild-selected":"")}>
            <div className="production-output-index"><span>{String(row.index).padStart(2,"0")}</span><label className="production-output-rebuild-check" title={t("选择此分镜；同一选择可用于批量重做或 AI 质检","Select this clip for either batch rerender or AI QC","このクリップを選択し、一括再生成またはAI検査に使用","選擇此分鏡；同一選擇可用於批量重做或 AI 質檢")}><input type="checkbox" checked={rebuildSelected} disabled={!!busy||automationActive||outputs.active_jobs>0} onChange={()=>toggleOutputSegmentSelection(row.segment_id)}/><i>{rebuildSelected?t("已选","Selected","選択済み","已選"):t("选择","Select","選択","選擇")}</i></label></div>
            <div className="production-output-media">{previewTake?<><video controls playsInline preload="metadata" src={previewTake.scene_video_url||previewTake.video_url||""}/>{previewBadge&&<span className="production-review-only-badge">{previewBadge}</span>}</>:<div className="production-video-placeholder"><Video size={24}/><span>{row.project_id?t("尚无完成的视频","No completed video yet","完成した映像はまだありません","尚無完成的影片"):t("先创建 H3 工程","Create the H3 project first","先にH3プロジェクトを作成","先建立 H3 專案")}</span></div>}</div>
            <div className="production-output-info"><strong>{row.title}</strong><span>{previewTake?`${previewLabel} · ${previewTake.seed!=null?"Seed "+previewTake.seed:t("已完成","Ready","完成","已完成")} · ${formatSeconds(previewTake.elapsed_seconds)}`:t("等待本段生成完成","Waiting for this clip","このクリップの生成待ち","等待本段生成完成")}</span>
              {quality&&quality.required&&<section className={"production-quality-review "+quality.status+(quality.accepted?" accepted-override":"")}><div className="production-quality-head"><strong>{quality.status==="failed"?(quality.accepted?t("人工判定合格 · 原质检问题保留","Accepted by human · original QC findings retained","手動合格・元の検査結果を保持","人工判定合格 · 原質檢問題保留"):t("质检未通过 · 未采用","Review failed · not adopted","品質検査不合格・未採用","質檢未通過 · 未採用")):quality.status==="pending"||quality.status==="reviewing"?t("等待视频质检","Waiting for quality review","品質検査待ち","等待影片質檢"):quality.status==="manual_review"?t("基础检查完成 · 请人工复核","Basic checks complete · review manually","基本検査完了・手動確認","基礎檢查完成 · 請人工複核"):quality.status==="warning"?t("质检通过 · 有复核建议","Review passed · notes","品質検査合格・確認事項あり","質檢通過 · 有複核建議"):t("质检通过","Quality review passed","品質検査合格","質檢通過")}</strong><div className="production-quality-head-meta"><span>{qualityTake?.seed!=null?"Seed "+qualityTake.seed:""}</span>{qualitySelectable&&<label className="production-quality-select"><input type="checkbox" checked={rebuildSelected} onChange={()=>toggleOutputSegmentSelection(row.segment_id)}/><i>{rebuildSelected?t("已选择","Selected","選択済み","已選擇"):t("选择片段","Select clip","クリップを選択","選擇片段")}</i></label>}</div></div><p>{quality.summary}</p>{quality.accepted&&quality.overridden_at&&<p className="production-quality-override-note">{t("你已查看证据并人工放行；原始告警仍保留用于追溯。","You reviewed the evidence and manually released this take; the original findings remain for audit.","証拠を確認して手動承認しました。元の警告は追跡用に保持されます。","你已查看證據並人工放行；原始告警仍保留供追溯。")}</p>}{!!quality.issues?.length&&<div className="production-quality-issues">{quality.issues.slice(0,6).map((issue,index)=><p className={issue.severity} key={issue.code+index}><b>{issue.code.replaceAll("_"," ")}</b><span>{issue.message}</span>{issue.confidence!=null&&<em>{Math.round(issue.confidence*100)}%</em>}</p>)}</div>}{quality.repair_direction&&<div className="production-quality-repair"><b>{t("建议修复要求","Suggested repair","修正案","建議修復要求")}</b><span>{quality.repair_direction}</span></div>}<div className="production-quality-actions"><button disabled={!!busy||automationActive||outputs.active_jobs>0} onClick={()=>qualityTake&&void reviewTake(row,qualityTake)}><RefreshCw size={14}/>{t("重新质检","Review again","再検査","重新質檢")}</button>{quality.status==="failed"&&!quality.accepted&&<button disabled={production.task_state==="paused"||!!busy||automationActive||outputs.active_jobs>0} onClick={()=>qualityTake&&void acceptQualityOverride(row,qualityTake)}><Check size={14}/>{t("人工判定合格","Accept after review","手動で合格","人工判定合格")}</button>}{quality.status==="failed"&&quality.repair_direction&&!quality.accepted&&<button className="primary" disabled={production.task_state==="paused"||!!busy||automationActive||outputs.active_jobs>0} onClick={()=>qualityTake&&void approveQualityRepair(row,qualityTake)}><RefreshCw size={14}/>{t("批准修复并重做","Approve repair and rerender","修正と再生成を承認","批准修復並重做")}</button>}</div></section>}
              {qualityTake&&["legacy","unreviewed"].includes(quality?.status||"")&&<section className="production-quality-review manual_review"><div className="production-quality-head"><strong>{t("初版可用 · 不满意时再质检","Initial cut ready · review only if needed","初版利用可・必要時のみ検査","初版可用 · 不滿意時再質檢")}</strong><label className="production-quality-select"><input type="checkbox" checked={rebuildSelected} onChange={()=>toggleOutputSegmentSelection(row.segment_id)}/><i>{rebuildSelected?t("已选择","Selected","選択済み","已選擇"):t("选择片段","Select clip","クリップを選択","選擇片段")}</i></label></div><p>{t("该版本已经进入初版合片。若观看后发现角色、画面、道具或连续性问题，可在这里启动 AI 质检；系统不会自行质检或重做。","This take is already included in the initial cut. If you notice cast, image, prop or continuity problems, start AI QC here; Studio will not review or rerender it on its own.","このテイクは初版に使用済みです。人物・画面・小道具・連続性に問題があれば、ここでAI検査を開始してください。自動検査や再生成は行いません。","此版本已進入初版合片。若觀看後發現角色、畫面、道具或連續性問題，可在此啟動 AI 質檢；系統不會自行質檢或重做。")}</p><div className="production-quality-actions"><button className="primary" disabled={!!busy||automationActive||outputs.active_jobs>0} onClick={()=>void reviewTake(row,qualityTake)}><Check size={14}/>{t("AI 质检本段","AI review this take","このテイクをAI検査","AI 質檢本段")}</button></div></section>}
              <div className="production-output-dialogue"><b>{t("本段对白 · 对照视频听","Clip dialogue · check against the video","このクリップの台詞・映像と照合","本段對白 · 對照影片聽")}</b>{segment?.dialogue?.length?segment.dialogue.map((line,index)=><p key={index}><strong>{line.speaker||t("未署名","Unknown speaker","話者未設定","未署名")}{line.voiceover?" · "+t("画外音","off-screen","画面外","畫外音"):""}</strong><span>{line.text}</span></p>):<small>{t("本段无对白；检查动作、音效和画面连续性。","No dialogue in this clip; check action, sound and visual continuity.","このクリップに台詞はありません。動作・音・映像の連続性を確認してください。","本段無對白；檢查動作、音效和畫面連續性。")}</small>}</div>
              {(activeJob?.output_folder||previewTake?.output_folder)&&<code className="production-output-folder">ComfyUI/output/{activeJob?.output_folder||previewTake?.output_folder}</code>}
              {activeJob&&<div className="production-active-job">{isUncertain?<RefreshCw size={15}/>:<LoaderCircle className="spin" size={15}/>}<span><b>{activeJob.stage||activeJob.status}</b> · {formatSeconds(activeJob.elapsed_seconds)}</span>{isUncertain?<button onClick={()=>void run(t("核对中断的视频任务","Check interrupted video task","中断した映像タスクを確認","核對中斷的影片任務"),async()=>{await api("/video/runs/"+activeJob.id+"/resolve",{},undefined,"POST",{timeoutMs:45000});await refreshOutputs(production.id,true);setNotice(t("已核对该任务；若 ComfyUI 中没有原任务，现在可以从本段重新生成。","The task was checked. If no original ComfyUI job remains, this clip can now be generated again.","タスクを確認しました。元のComfyUIタスクがなければ、このクリップを再生成できます。","已核對該任務；若 ComfyUI 中沒有原任務，現在可以從本段重新生成。"));})}><RefreshCw size={13}/>{t("核对并解锁","Check & unlock","確認して解除","核對並解鎖")}</button>:<button onClick={()=>void stopVideo(activeJob)}><Square size={13}/>{t("停止","Stop","停止","停止")}</button>}</div>}
              <label>{t("本段采用版本","Adopted take for this clip","このクリップの採用テイク","本段採用版本")}<select value={selected?.id||""} disabled={!readyTakes.length} onChange={e=>void selectVideo(row,e.target.value)}>
                {!readyTakes.length&&<option value="">{t("暂无成功版本","No successful take","成功テイクなし","暫無成功版本")}</option>}{readyTakes.map((job,i)=><option key={job.id} value={job.id} disabled={job.quality_review?.status==="failed"&&!job.quality_review?.accepted}>{t("版本","Take","テイク","版本")} {readyTakes.length-i}{job.seed!=null?" · Seed "+job.seed:""}{job.quality_review?.status==="failed"&&!job.quality_review?.accepted?t(" · 质检未通过"," · QC rejected","・品質検査不合格"," · 質檢未通過"):job.quality_review?.status==="failed"&&job.quality_review?.accepted?t(" · 人工放行"," · human accepted","・手動承認"," · 人工放行"):row.selection==="latest"&&job.id===selected?.id?t(" · 最新自动采用"," · latest auto choice"," · 最新を自動採用"," · 最新自動採用"):""}</option>)}</select></label>
              <div><span>{row.candidates.length} {t("个生成记录","render records","件の生成履歴","個生成記錄")}</span><span className="production-row-actions">{segment&&<><button disabled={production.task_state==="paused"||!!busy||automationActive||outputs.active_jobs>0} onClick={()=>void rebuildPrompt(segment,true)}><Sparkles size={14}/>{t("重做第 "+row.index+" 段提示词","Regenerate clip "+row.index+" prompt","クリップ "+row.index+" のプロンプトを再生成","重做第 "+row.index+" 段提示詞")}</button><button disabled={production.task_state==="paused"||!!busy||automationActive||outputs.active_jobs>0} onClick={()=>void generateVideo(segment)}><RefreshCw size={14}/>{t("重做第 "+row.index+" 段视频","Regenerate clip "+row.index+" video","クリップ "+row.index+" の映像を再生成","重做第 "+row.index+" 段影片")}</button></>}{row.project_id&&<button onClick={async()=>{await onOpenProject(row.project_id!);onStudio();}}>{t("打开本段 H3","Open clip in H3","このクリップをH3で開く","開啟本段 H3")}</button>}</span></div></div>
            </article></React.Fragment>})}</div>
          <div className={outputs.final_ready?"production-final ready":"production-final"}><div><span className="eyebrow">{t("当前成片","CURRENT FILM","現在の完成映像","目前成片")}</span><h3>{t("当前合并成片","Current assembled film","現在の結合映像","目前合併成片")}</h3>
            <p>{outputs.final_ready&&outputs.manual_quality_pending_count>0?t("初版成片已经自动合并，可以先完整观看。无需例行质检；只有不满意的镜头才在上方按需启动 AI 质检。批准修复生成新版本后，系统会自动重新合并。","The initial cut is assembled and ready to watch. Routine QC is unnecessary; start AI QC above only for unsatisfactory shots. When an approved repair creates a new take, Studio reassembles automatically.","初版を自動結合し、通して確認できます。定例検査は不要で、不満なショットだけ上でAI検査してください。承認した修正で新版ができると自動で再結合します。","初版成片已經自動合併，可以先完整觀看。無需例行質檢；只有不滿意的鏡頭才在上方按需啟動 AI 質檢。批准修復生成新版本後，系統會自動重新合併。"):(outputs.final_ready?t("当前采用版本已按分镜顺序合并；后续更换或修复任一采用版本时会自动生成更新后的成片。","The current adopted takes are assembled in storyboard order. Replacing or repairing an adopted take automatically creates an updated film.","現在の採用テイクを絵コンテ順に結合しました。採用テイクの交換・修正後は更新版を自動生成します。","目前採用版本已按分鏡順序合併；後續更換或修復任一採用版本時會自動生成更新後的成片。"):outputs.all_ready&&outputs.manual_quality_pending_count>0?t("视频已经全部生成，后台正在自动合并初版；无需先做生成后质检。","Every video is ready and the initial cut is being assembled in the background; post-render QC is not required first.","全映像が完成し、初版をバックグラウンドで自動結合中です。生成後検査を先に行う必要はありません。","影片已全部生成，背景正在自動合併初版；無需先做生成後質檢。"):outputs.all_ready&&!outputs.quality_ready?t("按需质检已有不合格版本；请人工放行或批准修复，修复完成后会自动重新合片。","Optional QC rejected one or more takes. Accept them or approve repairs; the film reassembles automatically after the repair.","任意検査で不合格テイクがあります。手動承認または修正を承認すると、修正完了後に自動再結合します。","按需質檢已有不合格版本；請人工放行或批准修復，修復完成後會自動重新合片。"):outputs.all_ready?t("采用版本已齐全，后台会自动完成初版合片。","All adopted takes are ready; the initial cut will be assembled automatically in the background.","採用テイクが揃い、初版をバックグラウンドで自動結合します。","採用版本已齊全，背景會自動完成初版合片。"):t("缺少的分镜会保留为空，不会拿错误项目的视频补位。","Missing clips stay empty; videos from another project are never substituted.","不足クリップは空欄のままにし、別プロジェクトの映像で代用しません。","缺少的分鏡會保留為空，不會拿錯誤專案的影片補位。"))}</p></div>
            {outputs.final_ready&&outputs.final_url&&<div className="production-final-player"><video controls playsInline preload="metadata" src={outputs.final_url}/><div className="production-film-location"><strong>{t("已自动保存在本机，无需再下载","Saved locally; no download required","ローカルに保存済み・ダウンロード不要","已自動儲存在本機，無需再下載")}</strong><code title={outputs.file_path||""}>{outputs.file_path}</code><div className="production-actions"><button onClick={()=>void openProductionFilmFolder()} disabled={!!busy}><FolderOpen size={16}/>{t("打开文件位置","Open file location","保存場所を開く","開啟檔案位置")}</button>{outputs.download_url&&<a href={outputs.download_url}><Download size={16}/>{t("另存副本","Download a copy","コピーを保存","另存副本")}</a>}</div></div></div>}</div>
        </>}
      </section>
    </>}
  </main>;
}
