"""Integration tests use temporary storage and mocked LM/Comfy/GPU only."""
import base64
import copy
import importlib
import io
import json
import sys
import uuid
import zipfile
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend.projects import new_project, merge_plan, merge_assist, check_project
from backend import resources
from backend.lmstudio import LMStudioClient


class FakeLM:
    def __init__(self, loaded=None):
        self.loaded = copy.deepcopy(loaded or [])
        self.loads = []
        self.unloads = []

    def loaded_instances(self):
        return copy.deepcopy(self.loaded)

    def models(self):
        return [{"id": "vision", "model_key": "vision"}]

    def load_model(self, model, **kwargs):
        self.loads.append((model, kwargs))
        self.loaded.append({"id": "owned", "model_key": model})
        return {"instance_id": "owned"}

    def unload_model(self, instance):
        self.unloads.append(instance)
        self.loaded = [m for m in self.loaded if m["id"] != instance]
        return {"unloaded": True}

    def complete_json(self, model, system, content, schema, **options):
        """Return a contract-shaped language pass without touching hardware."""
        request = json.loads(content)
        directions = [
            {"index": item["index"], "text": "Translated direction."}
            for item in request.get("direction_segments", [])
        ]
        dialogue_text = {
            "Simplified Chinese": "测试对白。",
            "Traditional Chinese": "測試對白。",
            "Japanese written only in hiragana; convert kanji and katakana to their contextual hiragana readings": "てすとせりふ。",
        }.get(request.get("target_dialogue_language"), "Test dialogue.")
        dialogue = [
            {"index": item["index"], "text": dialogue_text}
            for item in request.get("dialogue", [])
        ]
        return {"direction_segments": directions, "dialogue": dialogue}


def denied(*args, **kwargs):
    raise AssertionError("Unexpected hardware/network operation in mocked integration test")


@pytest.fixture(autouse=True)
def no_hardware(monkeypatch):
    monkeypatch.setattr(resources, "tcp_listener_ports", lambda: None)
    monkeypatch.setattr(resources.subprocess, "run", denied)
    monkeypatch.setattr(httpx, "get", denied)
    monkeypatch.setattr(httpx, "post", denied)
    monkeypatch.setattr(LMStudioClient, "_request", denied)


@pytest.fixture
def server(tmp_path, monkeypatch):
    # Import app only after isolated data location is configured.
    monkeypatch.setenv("H3_STUDIO_DATA", str(tmp_path / "studio-data"))
    sys.modules.pop("backend.app", None)
    module = importlib.import_module("backend.app")
    monkeypatch.setattr(module, "gpu_snapshot", lambda: {"used_mib": 1000})
    monkeypatch.setattr(resources, "gpu_snapshot", lambda: {"used_mib": 1000})
    fake = FakeLM()
    monkeypatch.setattr(module, "client", lambda: fake)
    monkeypatch.setattr(module.RESOURCES, "get_client", lambda: fake)
    monkeypatch.setattr(module.RESOURCES, "queues", lambda: [])
    with TestClient(module.app, base_url="http://127.0.0.1:8766", raise_server_exceptions=False) as client:
        yield module, client, fake


def auth(module):
    return {"X-H3-Token": module.TOKEN, "Origin": "http://127.0.0.1:8766"}


def test_long_single_episode_uses_bounded_deterministic_episode_metadata(server, monkeypatch):
    module, _client, _fake = server
    source = new_project()
    brief = "The courier crosses the station and checks the signal. " * 800
    production = module.production_manager().create({
        "source_project": source,
        "brief": brief,
        "episode_count": 1,
        "episode_minutes": 20,
    })
    monkeypatch.setattr(
        module, "_generate_production_text_cards",
        lambda production_id, _force=False: module.production_manager().get(production_id))
    monkeypatch.setattr(module.RESOURCES, "run_ai", lambda model, operation: operation(model))
    monkeypatch.setattr(
        module, "client",
        lambda: (_ for _ in ()).throw(
            AssertionError("an oversized administrative episode request must not be sent")))

    result = module.production_episode_plan(production["id"], {"use_ai": True})

    assert len(result["episodes"]) == 1
    assert len(result["episodes"][0]["story"]) > 30000
    assert result["episodes"][0]["story"] == brief.strip()


def test_failed_text_card_plan_invalidates_stale_readiness_and_stops_episode_planning(tmp_path, monkeypatch):
    monkeypatch.setenv("H3_STUDIO_DATA", str(tmp_path / "studio-data"))
    sys.modules.pop("backend.app", None)
    module = importlib.import_module("backend.app")
    production = module.production_manager().create({
        "source_project": new_project(),
        "brief": "A changed source story that still needs current text cards.",
        "episode_count": 1,
        "episode_minutes": 1,
    })
    production["card_plan_source_hash"] = "stale-source-hash"
    module.production_manager().save(production)
    monkeypatch.setattr(
        module.RESOURCES, "run_ai",
        lambda *_args, **_kwargs: (_ for _ in ()).throw(
            resources.ResourceError("H3 memory release could not be verified")))

    failed = module._generate_production_text_cards(production["id"], False)

    assert failed["card_plan_source_hash"] == ""
    assert "Existing cards were preserved" in failed["card_planner_warning"]
    with pytest.raises(ValueError, match="memory release could not be verified"):
        module.production_episode_plan(production["id"], {"use_ai": True})
    with pytest.raises(ValueError, match="memory release could not be verified"):
        module.production_plan(production["id"], {"use_ai": True})


def test_only_the_known_windows_proactor_disconnect_is_suppressed(server):
    module, _client, _fake = server

    class Reset10054(ConnectionResetError):
        winerror = 10054

    expected = {
        'exception': Reset10054('peer closed'),
        'handle': '<Handle _ProactorBasePipeTransport._call_connection_lost(None)>',
    }
    wrong_callback = {**expected, 'handle': '<Handle application_callback()>'}
    real_failure = {
        'exception': RuntimeError('application failed'),
        'handle': '<Handle _ProactorBasePipeTransport._call_connection_lost(None)>',
    }

    assert module._benign_proactor_disconnect(expected) is True
    assert module._benign_proactor_disconnect(wrong_callback) is False
    assert module._benign_proactor_disconnect(real_failure) is False


def test_production_video_job_counts_keep_lost_requests_separate(server):
    module, _client, _fake = server
    counts = module._production_video_job_counts([
        {'candidates': [{'status': 'succeeded'}, {'status': 'uncertain'}]},
        {'candidates': [{'status': 'queued'}, {'status': 'running'}, {'status': 'failed'}]},
    ])
    assert counts == {'active_jobs': 2, 'uncertain_jobs': 1}


def test_quality_context_separates_remote_panels_from_physical_cast(server):
    module, _client, _fake = server
    koko_id, besi_id = str(uuid.uuid4()), str(uuid.uuid4())
    production = {
        'brief': 'Koko and Besi talk remotely from separate rooms.', 'episode_count': 1,
        'style_bible': 'restrained anime drama',
        'cards': {'characters': [
            {'id': koko_id, 'name': 'Koko', 'description': 'long black hair'},
            {'id': besi_id, 'name': 'Besi', 'description': 'short dark hair'},
        ]},
    }
    segment = {
        'index': 26, 'title': 'Separate rooms', 'device_view': 'performance',
        'story': 'They talk remotely.', 'setting': 'Split locations in their separate rooms.',
        'action': 'Alternating matching close-ups: Koko speaks and Besi answers.',
        'ending': 'Each remains in a separate room.', 'image_prompt': 'remote conversation',
        'dialogue': [], 'card_selection': {'characters': ['Koko', 'Besi']},
        'cast_timeline': {'visible_start': ['Koko', 'Besi'], 'visible_end': ['Koko', 'Besi'],
                          'enters': [], 'exits': [], 'offscreen': [], 'mentioned_only': []},
        'continuity_state': {},
        'preflight_issues': [{
            'severity': 'warning', 'code': 'dense_cast',
            'message': 'Review identity stability carefully.',
            'suggestion': 'Prefer two simpler setups.',
        }],
    }

    context = module._quality_visual_context(production, segment, [])

    assert context['required_visible_first'] == []
    assert context['required_visible_last'] == []
    assert context['display_only'] == ['Koko', 'Besi']
    assert context['must_not_be_physical'] == ['Koko', 'Besi']
    assert 'REMOTE-CALL PANEL GEOMETRY LOCK' in context['device_geometry_contract']
    assert [row['name'] for row in context['characters']] == ['Koko', 'Besi']
    assert context['complexity_review_focus'] == [{
        'code': 'dense_cast', 'message': 'Review identity stability carefully.',
        'suggestion': 'Prefer two simpler setups.',
    }]


def test_quality_boundary_cast_repairs_entrance_conflicts_and_closeup_crops(server):
    module, _client, _fake = server
    timeline = {
        'visible_start': ['Mimi', 'Pokke', 'Nox'],
        'visible_end': ['Mimi', 'Pokke', 'Nox'],
        'enters': ['Nox'], 'exits': [],
    }
    segment = {'shot_contract': {
        'shot_size': 'close_up',
        'opening_composition': "Mimi's profile facing the mirror",
        'ending_composition': 'Ensemble reaction shot including Nox',
    }}

    present_first, required_first = module._quality_boundary_cast(
        segment, timeline, ['Mimi', 'Pokke', 'Nox'], 'first')
    present_last, required_last = module._quality_boundary_cast(
        segment, timeline, ['Mimi', 'Pokke', 'Nox'], 'last')

    assert present_first == ['Mimi', 'Pokke']
    assert required_first == ['Mimi']
    assert present_last == ['Mimi', 'Pokke', 'Nox']
    assert required_last == ['Mimi', 'Pokke', 'Nox']


def test_quality_boundary_cast_does_not_require_background_cast_in_reaction_closeup(server):
    module, _client, _fake = server
    timeline = {
        'visible_start': ['Pokke', 'Bokka', 'Moko', 'Chappi'],
        'visible_end': ['Pokke', 'Bokka', 'Moko', 'Chappi', 'Mirror Bird'],
        'enters': ['Mirror Bird'], 'exits': [],
    }
    segment = {'shot_contract': {
        'shot_size': 'close_up',
        'opening_composition': 'Over-the-shoulder from Pokke to the wrench',
        'ending_composition': "Close-up on Pokke's shocked expression",
    }}

    _, required_first = module._quality_boundary_cast(
        segment, timeline, ['Pokke', 'Bokka', 'Moko', 'Chappi', 'Mirror Bird'], 'first')
    _, required_last = module._quality_boundary_cast(
        segment, timeline, ['Pokke', 'Bokka', 'Moko', 'Chappi', 'Mirror Bird'], 'last')

    assert required_first == ['Pokke']
    assert required_last == ['Pokke']


def test_quality_prop_contract_only_makes_authored_visible_props_strict(server):
    module, _client, _fake = server
    segment = {
        'story': 'Bokka admires herself in the Leaf Magic Mirror.',
        'action': 'Bokka checks her bow in the Leaf Magic Mirror.',
        'ending': 'Bokka looks upward.', 'image_prompt': '',
        'shot_contract': {'opening_composition': 'Bokka facing the mirror',
                          'ending_composition': 'Bokka looks up'},
        'continuity_state': {
            'prop_holders_start': [
                {'prop': 'Leaf Magic Mirror', 'holder': 'Bokka'},
                {'prop': 'Three-Button Remote', 'holder': 'Bokka'},
            ],
            'prop_holders_end': [
                {'prop': 'Leaf Magic Mirror', 'holder': 'Bokka'},
                {'prop': 'Three-Button Remote', 'holder': 'Bokka'},
            ],
        },
    }

    contract = module._quality_prop_contract(segment)

    assert contract['critical_names'] == ['Leaf Magic Mirror']
    assert contract['continuity_names'] == ['Three-Button Remote']
    assert [row['prop'] for row in contract['critical_start']] == ['Leaf Magic Mirror']
    assert [row['prop'] for row in contract['continuity_start']] == ['Three-Button Remote']


def test_quality_reference_selection_accepts_canonical_card_names(server, monkeypatch):
    module, _client, _fake = server
    asset_id, card_id = str(uuid.uuid4()), str(uuid.uuid4())
    folder = module.DATA / 'assets' / asset_id
    folder.mkdir(parents=True)
    Image.new('RGB', (32, 32), (100, 120, 140)).save(folder / 'koko.png')
    monkeypatch.setattr(module, 'asset_meta', lambda _ident: {
        'filename': 'koko.png', 'media_type': 'image'})
    production = {'cards': {'characters': [{
        'id': card_id, 'name': 'Koko', 'asset_ids': [asset_id]}], 'styles': []}}
    segment = {'card_selection': {'characters': ['Koko']}}

    rows = module._quality_reference_rows(production, segment)

    assert len(rows) == 1
    assert rows[0]['label'] == 'IDENTITY Koko'


def test_production_outputs_never_adopts_a_take_older_than_current_prompt(server, monkeypatch):
    module, _client, _fake = server
    production_id, segment_id, project_id = (str(uuid.uuid4()) for _ in range(3))
    old_id, current_id = str(uuid.uuid4()), str(uuid.uuid4())
    production = {
        'id': production_id, 'auto_merge': True, 'timings': {},
        'segments': [{
            'id': segment_id, 'index': 1, 'title': 'Phone insert',
            'project_id': project_id, 'status': 'ready', 'prompt_updated_at': 200.0,
            'selected_video_run_id': old_id,
        }],
    }
    old = {'id': old_id, 'project_id': project_id, 'operation': 'video',
           'status': 'succeeded', 'video_url': '/old.mp4', 'created_at': 100.0}
    current = {'id': current_id, 'project_id': project_id, 'operation': 'video',
               'status': 'succeeded', 'video_url': '/current.mp4', 'created_at': 201.0}

    class Productions:
        def get(self, _ident):
            return copy.deepcopy(production)

        def list(self):
            return []

    monkeypatch.setattr(module, 'production_manager', lambda: Productions())

    result = module.production_outputs(production_id, [old, current])

    assert result['all_ready']
    assert result['segments'][0]['selected']['id'] == current_id
    assert [run['id'] for run in result['segments'][0]['candidates']] == [old_id, current_id]

    missing = module.production_outputs(production_id, [old])
    assert not missing['all_ready']
    assert missing['segments'][0]['selected'] is None
    assert missing['final_ready'] is False


def test_stale_project_with_legacy_take_is_optional_upgrade_not_blocking(server, monkeypatch):
    module, _client, _fake = server
    production_id, segment_id, project_id, run_id = (str(uuid.uuid4()) for _ in range(4))
    production = {
        'id': production_id, 'auto_merge': True, 'timings': {},
        'segments': [{
            'id': segment_id, 'index': 1, 'title': 'Historical clip',
            'project_id': project_id, 'status': 'stale',
            'selected_video_run_id': run_id,
        }],
    }
    take = {'id': run_id, 'project_id': project_id, 'operation': 'video',
            'status': 'succeeded', 'video_url': '/legacy.mp4', 'created_at': 100.0}

    class Productions:
        def get(self, _ident):
            return copy.deepcopy(production)

        def list(self):
            return []

    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    result = module.production_outputs(production_id, [take])

    assert result['all_ready']
    assert result['segments'][0]['legacy_upgrade'] is True
    assert result['legacy_upgrade_count'] == 1
    assert result['legacy_unreviewed_count'] == 1
    assert result['blocking_stale_count'] == 0


def test_renderer_rule_upgrade_keeps_reviewed_adopted_take_usable(server, monkeypatch):
    module, _client, _fake = server
    production_id, segment_id, project_id, run_id = (str(uuid.uuid4()) for _ in range(4))
    production = {
        'id': production_id, 'auto_merge': True, 'timings': {},
        'segments': [{
            'id': segment_id, 'index': 1, 'title': 'Existing reviewed clip',
            'project_id': project_id, 'status': 'stale',
            'stale_reasons': [
                '本段需要新的最终人物、屏幕、镜子与文字道具渲染保护，请重新生成提示词后再生成视频'],
            'selected_video_run_id': run_id,
        }],
    }
    take = {'id': run_id, 'project_id': project_id, 'operation': 'video',
            'status': 'succeeded', 'video_url': '/reviewed.mp4', 'created_at': 100.0}

    class Productions:
        def get(self, _ident):
            return copy.deepcopy(production)

        def list(self):
            return []

    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    monkeypatch.setattr(module, '_production_quality_descriptor', lambda *_args: {
        'status': 'passed', 'required': False, 'accepted': True,
        'summary': 'Reviewed.', 'issues': [],
    })

    result = module.production_outputs(production_id, [take])

    assert result['all_ready']
    assert result['segments'][0]['legacy_upgrade'] is True
    assert result['legacy_upgrade_count'] == 1
    assert result['blocking_stale_count'] == 0


def test_story_change_still_blocks_reviewed_stale_take(server, monkeypatch):
    module, _client, _fake = server
    production_id, segment_id, project_id, run_id = (str(uuid.uuid4()) for _ in range(4))
    production = {
        'id': production_id, 'auto_merge': True, 'timings': {},
        'segments': [{
            'id': segment_id, 'index': 1, 'title': 'Changed story clip',
            'project_id': project_id, 'status': 'stale',
            'stale_reasons': ['分镜内容或时长在 H3 工程创建后发生了变化'],
            'selected_video_run_id': run_id,
        }],
    }
    take = {'id': run_id, 'project_id': project_id, 'operation': 'video',
            'status': 'succeeded', 'video_url': '/old-story.mp4', 'created_at': 100.0}

    class Productions:
        def get(self, _ident):
            return copy.deepcopy(production)

        def list(self):
            return []

    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    monkeypatch.setattr(module, '_production_quality_descriptor', lambda *_args: {
        'status': 'passed', 'required': False, 'accepted': True,
        'summary': 'Reviewed.', 'issues': [],
    })

    result = module.production_outputs(production_id, [take])

    assert result['all_ready']
    assert result['segments'][0]['legacy_upgrade'] is False
    assert result['legacy_upgrade_count'] == 0
    assert result['blocking_stale_count'] == 1


def test_batch_legacy_review_returns_before_background_work(server, monkeypatch):
    module, client, _fake = server
    production_id = str(uuid.uuid4())
    started = []

    class Productions:
        def assert_active(self, ident):
            assert ident == production_id
            return {'id': ident}

    class DeferredThread:
        def __init__(self, *, target, args, **_kwargs):
            self.target, self.args = target, args

        def start(self):
            started.append((self.target, self.args))

    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    monkeypatch.setattr(module.threading, 'Thread', DeferredThread)
    monkeypatch.setattr(module, 'production_outputs', lambda ident: {'production_id': ident})
    module.PRODUCTION_QUALITY_JOBS.clear()

    response = client.post(
        f'/api/productions/{production_id}/quality',
        headers=auth(module), json={'legacy_only': True})

    assert response.status_code == 200
    assert response.json()['quality_batch']['status'] == 'running'
    assert response.json()['outputs']['production_id'] == production_id
    assert len(started) == 1


def test_batch_rereview_accepts_only_completed_takes_from_this_production(server, monkeypatch):
    module, client, _fake = server
    production_id, run_id = str(uuid.uuid4()), str(uuid.uuid4())
    started = []

    class Productions:
        def assert_active(self, ident):
            assert ident == production_id
            return {'id': ident}

    class DeferredThread:
        def __init__(self, *, target, args, **_kwargs):
            self.target, self.args = target, args

        def start(self):
            started.append((self.target, self.args))

    overview = {
        'production_id': production_id,
        'segments': [{'candidates': [{'id': run_id, 'status': 'succeeded'}]}],
    }
    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    monkeypatch.setattr(module.threading, 'Thread', DeferredThread)
    monkeypatch.setattr(module, 'production_outputs', lambda ident: {
        **overview, 'production_id': ident})
    module.PRODUCTION_QUALITY_JOBS.clear()

    response = client.post(
        f'/api/productions/{production_id}/quality', headers=auth(module),
        json={'legacy_only': False, 'run_ids': [run_id]})

    assert response.status_code == 200
    assert response.json()['quality_batch']['target_count'] == 1
    assert started[0][1] == (production_id, False, [run_id])

    module.PRODUCTION_QUALITY_JOBS.clear()
    rejected = client.post(
        f'/api/productions/{production_id}/quality', headers=auth(module),
        json={'legacy_only': False, 'run_ids': [str(uuid.uuid4())]})
    assert rejected.status_code == 400
    assert 'outside this production' in rejected.json()['detail'].lower()


def test_rejected_take_becomes_adoptable_only_after_human_override(server, monkeypatch):
    module, _client, _fake = server
    production_id, segment_id, project_id, run_id = (str(uuid.uuid4()) for _ in range(4))
    production = {
        'id': production_id, 'auto_merge': True, 'timings': {},
        'segments': [{
            'id': segment_id, 'index': 1, 'title': 'Reviewed take',
            'project_id': project_id, 'status': 'ready',
            'selected_video_run_id': run_id,
        }],
    }
    take = {'id': run_id, 'project_id': project_id, 'operation': 'video',
            'status': 'succeeded', 'video_url': '/reviewed.mp4', 'created_at': 300.0}

    class Productions:
        def get(self, _ident):
            return copy.deepcopy(production)

    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    accepted = {'value': False}
    monkeypatch.setattr(module, '_production_quality_descriptor', lambda *_args: {
        'status': 'failed', 'required': True, 'accepted': accepted['value'],
        'summary': 'One sampled-frame defect.', 'issues': [],
    })

    rejected = module.production_outputs(production_id, [take])
    assert not rejected['all_ready']
    assert rejected['segments'][0]['selected'] is None
    assert rejected['segments'][0]['candidates'][0]['quality_review']['status'] == 'failed'

    accepted['value'] = True
    overridden = module.production_outputs(production_id, [take])
    assert overridden['all_ready']
    assert overridden['quality_ready']
    assert overridden['segments'][0]['selected']['id'] == run_id


def test_initial_film_signature_stays_visible_while_manual_qc_is_running(server, monkeypatch):
    module, _client, _fake = server
    production_id, segment_id, project_id, run_id = (str(uuid.uuid4()) for _ in range(4))
    production = {
        'id': production_id, 'auto_merge': True, 'timings': {},
        'segments': [{
            'id': segment_id, 'index': 1, 'title': 'Initial cut',
            'project_id': project_id, 'status': 'ready',
        }],
    }
    take = {'id': run_id, 'project_id': project_id, 'operation': 'video',
            'status': 'succeeded', 'video_url': '/initial.mp4', 'created_at': 300.0}

    class Productions:
        def get(self, _ident):
            return copy.deepcopy(production)

    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    monkeypatch.setattr(module, '_production_quality_descriptor', lambda *_args: {
        'status': 'reviewing', 'required': True, 'accepted': True,
        'summary': 'Manual QC in progress.', 'issues': [],
    })

    overview = module.production_outputs(production_id, [take])

    assert overview['all_ready']
    assert not overview['quality_ready']
    assert overview['quality_pending_count'] == 1
    assert overview['signature']


def test_batch_quality_acceptance_validates_then_releases_once(server, monkeypatch):
    module, client, _fake = server
    production_id = str(uuid.uuid4())
    segment_ids = [str(uuid.uuid4()), str(uuid.uuid4())]
    project_ids = [str(uuid.uuid4()), str(uuid.uuid4())]
    run_ids = [str(uuid.uuid4()), str(uuid.uuid4())]
    production = {
        'id': production_id, 'auto_merge': True,
        'segments': [
            {'id': segment_ids[index], 'index': index + 1,
             'project_id': project_ids[index], 'selected_video_run_id': None}
            for index in range(2)
        ],
    }
    runs = {
        run_ids[index]: {
            'id': run_ids[index], 'project_id': project_ids[index],
            'status': 'succeeded', 'video_url': f'/take-{index}.mp4',
        }
        for index in range(2)
    }
    saved_productions, saved_reviews, automation_starts = [], [], []

    class Productions:
        def assert_active(self, ident):
            assert ident == production_id
            return production

        def save(self, value):
            saved_productions.append(copy.deepcopy(value))
            return value

    class Videos:
        def get(self, ident):
            return copy.deepcopy(runs[ident])

    class Automation:
        def start(self, ident, **options):
            automation_starts.append((ident, options))
            return {'status': 'running'}

    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    monkeypatch.setattr(module, 'video_manager', lambda: Videos())
    monkeypatch.setattr(module, 'production_automation_manager', lambda: Automation())
    monkeypatch.setattr(module, '_production_quality_descriptor', lambda _p, segment_id, run_id: {
        'status': 'failed', 'required': True, 'accepted': False,
        'summary': f'QC evidence for {segment_id}',
        'issues': [{'code': 'duplicate_character', 'severity': 'error',
                    'message': f'Original finding for {run_id}'}],
    })

    def save_review(prod_id, segment_id, run_id, value):
        saved_reviews.append((prod_id, segment_id, run_id, copy.deepcopy(value)))
        return value

    monkeypatch.setattr(module, '_save_production_quality', save_review)
    monkeypatch.setattr(module, 'production_outputs', lambda ident: {
        'production_id': ident,
        'selected_run_ids': [row['selected_video_run_id'] for row in production['segments']],
    })

    response = client.post(
        f'/api/productions/{production_id}/quality/accept', headers=auth(module),
        json={'items': [
            {'segment_id': segment_ids[0], 'run_id': run_ids[0]},
            {'segment_id': segment_ids[1], 'run_id': run_ids[1]},
        ]})

    assert response.status_code == 200
    payload = response.json()
    assert payload['accepted_count'] == 2
    assert payload['outputs']['selected_run_ids'] == run_ids
    assert len(saved_reviews) == 2
    assert all(review[3]['accepted'] is True for review in saved_reviews)
    assert all(review[3]['issues'][0]['code'] == 'duplicate_character' for review in saved_reviews)
    assert len(saved_productions) == 1
    assert len(automation_starts) == 1
    assert automation_starts[0][1]['merge'] is True
    assert automation_starts[0][1]['review'] is False
    assert automation_starts[0][1]['requested_by'] == 'human_quality_override_batch'


def test_episode_automation_ignores_legacy_review_and_no_merge_switches(server, monkeypatch):
    module, client, _fake = server
    production_id = str(uuid.uuid4())
    starts = []

    class Productions:
        def get(self, ident):
            assert ident == production_id
            return {'id': ident, 'segments': []}

    class Automation:
        def start(self, ident, **options):
            starts.append((ident, options))
            return {'status': 'running', 'merge': options['merge'], 'review': options['review']}

    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    monkeypatch.setattr(module, 'production_automation_manager', lambda: Automation())
    monkeypatch.setattr(module, 'production_outputs', lambda ident: {'production_id': ident})

    response = client.post(
        f'/api/productions/{production_id}/automation/start', headers=auth(module),
        json={'merge': False, 'review': True})

    assert response.status_code == 200
    assert starts == [(production_id, {'merge': True, 'review': False})]

    response = client.post(
        f'/api/productions/{production_id}/automation/start', headers=auth(module),
        json={'regenerate_all': True})

    assert response.status_code == 200
    assert starts[-1] == (production_id, {
        'merge': True, 'review': False, 'regenerate_all': True})


def test_pausing_a_production_immediately_freezes_its_background_queue(tmp_path, monkeypatch):
    monkeypatch.setenv("H3_STUDIO_DATA", str(tmp_path / "studio-data"))
    sys.modules.pop("backend.app", None)
    module = importlib.import_module("backend.app")
    production_id = str(uuid.uuid4())
    production = {
        'id': production_id, 'task_state': 'active',
        'automation': {
            'status': 'running', 'stage': 'videos',
            'run_id': 'run-in-flight', 'request_id': 'request-in-flight',
        },
    }
    pauses = []

    class Productions:
        def get(self, ident):
            assert ident == production_id
            return copy.deepcopy(production)

        def update(self, ident, changes):
            assert ident == production_id
            production.update(copy.deepcopy(changes))
            return copy.deepcopy(production)

    class Automation:
        def pause(self, ident):
            assert ident == production_id
            pauses.append(ident)
            production['automation'].update(status='paused', stage='paused')

    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    monkeypatch.setattr(module, 'production_automation_manager', lambda: Automation())

    response = module.production_update(production_id, {'task_state': 'paused'})

    assert response['task_state'] == 'paused'
    assert response['automation']['status'] == 'paused'
    assert pauses == [production_id]


def test_concat_applies_one_final_loudness_master(server, monkeypatch, tmp_path):
    module, _client, _fake = server
    files = [tmp_path / 'one.mp4', tmp_path / 'two.mp4']
    for path in files:
        path.write_bytes(b'clip')
    calls = []

    def fake_run(command, **_kwargs):
        calls.append(command)
        Path(command[-1]).write_bytes(b'video')
        return type('Result', (), {'returncode': 0})()

    monkeypatch.setattr(module.subprocess, 'run', fake_run)
    output = tmp_path / 'film.mp4'

    module._concat_series_files(files, output)

    assert output.is_file()
    assert len(calls) == 2
    assert calls[0][calls[0].index('-c') + 1] == 'copy'
    assert 'dynaudnorm=f=500:g=15:p=0.9:m=10' in calls[1]
    assert calls[1][calls[1].index('-c:v') + 1] == 'copy'


def test_production_auto_continuation_uses_only_verified_preceding_take(server, monkeypatch):
    module, _client, _fake = server
    from backend import compiler
    previous_id, current_id, previous_project_id = (str(uuid.uuid4()) for _ in range(3))
    project = new_project()
    project['mode'] = 'ref2va'
    project['comfy_render'] = {'workflow_profile_id': 'builtin', 'continuation_source': 'stale-state.mmh3'}
    production = {'id': str(uuid.uuid4()), 'auto_continue_previous': True,
        'segments': [{'id': previous_id, 'index': 1, 'project_id': previous_project_id, 'status': 'ready'},
                     {'id': current_id, 'index': 2, 'project_id': project['id'], 'status': 'ready', 'duration': 10}]}
    source = {'id': str(uuid.uuid4()), 'project_id': previous_project_id,
        'status': 'succeeded', 'can_continue': True,
        'continuation_source': 'verified-state.mmh3'}
    submitted, boundary_actions = [], []

    class Manager:
        def list(self):
            return []
        def assert_active(self, _ident):
            return production
        def has_inherited_clip_directions(self, _production, _project):
            return False
        def assert_video_project_current(self, _production, _project, **_kwargs):
            return None
        def set_segment_prompt(self, *_args):
            return production
        def set_video_run(self, *_args):
            return production
        def apply_boundary_action(self, _production_id, previous_segment_id,
                                  segment_id, _run_id, action):
            boundary_actions.append((previous_segment_id, segment_id, action))
            production['segments'][1]['continue_previous'] = False
            return production

    class Videos:
        def submit(self, _request, snapshot, _prompt, *, parent_run_id=None):
            submitted.append((copy.deepcopy(snapshot['comfy_render']), parent_run_id))
            return {'id': str(uuid.uuid4())}

    monkeypatch.setattr(module, 'production_manager', lambda: Manager())
    monkeypatch.setattr(module, 'video_workflow_manager', lambda: type('Profiles', (), {'get': lambda self, _id: {'modes': ['ref2va'], 'builtin': True}})())
    monkeypatch.setattr(module, 'load_project', lambda _ident: copy.deepcopy(project))
    monkeypatch.setattr(module, 'production_outputs', lambda _ident: {'segments': [{'segment_id': previous_id, 'selected': source}]})
    monkeypatch.setattr(module, 'video_manager', lambda: Videos())
    monkeypatch.setattr(compiler, 'compile_project', lambda _project: {'valid': True, 'issues': [], 'prompt': 'test prompt'})
    from backend import prompt_quality
    monkeypatch.setattr(prompt_quality, 'review_compiled_prompt', lambda *_args, **_kwargs: {
        'status': 'passed', 'attempts': 0, 'issues': [], 'repairs': [],
        'prompt_sha256': '', 'checked_at': 0,
    })
    module.production_segment_video(production['id'], current_id, {'new_seed': False, 'request_id': str(uuid.uuid4())})
    render, parent = submitted[-1]
    assert parent == source['id']
    assert render['continuation_source'] == 'verified-state.mmh3'
    assert render['continuation_overlap_frames'] == 39
    assert render['duration_basis'] == 'new_footage'
    assert render['save_mmh3'] is True

    source['can_continue'] = False
    with pytest.raises(ValueError, match='verified .mmh3'):
        module.production_segment_video(production['id'], current_id, {'new_seed': False})
    assert len(submitted) == 1

    production['segments'][1]['continue_previous'] = True
    with pytest.raises(ValueError, match='boundary was changed to a hard cut'):
        module.production_segment_video(
            production['id'], current_id,
            {'new_seed': False, '_automation': True})
    assert boundary_actions == [(previous_id, current_id, 'hard_cut')]
    assert production['segments'][1]['continue_previous'] is False
    assert len(submitted) == 1

    production['segments'][1]['continue_previous'] = False
    module.production_segment_video(production['id'], current_id, {'new_seed': False})
    render, parent = submitted[-1]
    assert parent is None and 'continuation_source' not in render
    assert render['save_mmh3'] is True

    production['auto_continue_previous'] = False
    module.production_segment_video(production['id'], current_id, {'new_seed': False})
    render, parent = submitted[-1]
    assert parent is None and 'continuation_source' not in render

    production['auto_prompt_repair'] = False
    monkeypatch.setattr(prompt_quality, 'review_compiled_prompt',
                        lambda *_args, **_kwargs: (_ for _ in ()).throw(
                            AssertionError('fast mode must not review before video submission')))
    module.production_segment_video(production['id'], current_id, {'new_seed': False})
    assert len(submitted) == 4


def test_production_prompt_repairs_pre_render_quality_before_saving(server, monkeypatch):
    module, _client, _fake = server
    production_id, segment_id = str(uuid.uuid4()), str(uuid.uuid4())
    segment = {
        'id': segment_id, 'index': 1, 'duration': 10, 'status': 'ready',
        'prompt_direction': '',
    }
    production = {
        'id': production_id, 'language': 'en', 'prompt_version': 'continuity_director',
        'auto_prompt_repair': True, 'automation': {}, 'segments': [segment],
    }
    project = new_project()
    prompts, saved = [], []

    class Manager:
        def list(self):
            return []

        def assert_active(self, _ident):
            return copy.deepcopy(production)

        def materialise(self, _ident, _segment_id, **_kwargs):
            return {'production': copy.deepcopy(production), 'project': copy.deepcopy(project)}

        def set_segment_prompt(self, *args):
            saved.append(args)
            return copy.deepcopy(production)

    class Planner:
        def propose_plan(self, _model, _project, instructions, _persona):
            prompts.append(instructions)
            return {}

    failed = {
        'status': 'failed', 'attempts': 0,
        'issues': [{
            'severity': 'error', 'code': 'internal_cut',
            'message': 'The generated prompt contains one internal cut.',
            'repair_instruction': 'Replace the cut with one continuous camera move.',
            'repairable': True,
        }],
        'repairs': [], 'prompt_sha256': '', 'checked_at': 0,
    }
    passed = {
        'status': 'passed', 'attempts': 0, 'issues': [], 'repairs': [],
        'prompt_sha256': '', 'checked_at': 0,
    }
    reviews = iter((failed, passed))
    from backend import prompt_quality
    monkeypatch.setattr(module, 'production_manager', lambda: Manager())
    monkeypatch.setattr(module, 'client', lambda: Planner())
    monkeypatch.setattr(module.RESOURCES, 'run_ai', lambda model, operation: operation(model))
    monkeypatch.setitem(module.SETTINGS, 'ai_memory_mode', 'staged')
    monkeypatch.setattr(module, 'save_project', lambda candidate: None)
    monkeypatch.setattr(module, 'merge_plan', lambda baseline, _proposal: copy.deepcopy(baseline))
    monkeypatch.setattr(module, '_production_prompt_instructions', lambda *_args: 'Build one continuous shot.')
    monkeypatch.setattr(module, '_localise_candidate_for_h3', lambda _lm, _model, candidate: (
        candidate, {'valid': True, 'issues': [], 'prompt': 'quality checked prompt'}))
    monkeypatch.setattr(prompt_quality, 'review_generated_plan', lambda *_args: copy.deepcopy(next(reviews)))
    monkeypatch.setattr(prompt_quality, 'review_compiled_prompt', lambda *_args, **kwargs: {
        **copy.deepcopy(passed), 'attempts': kwargs.get('attempts', 0),
    })

    result = module.production_segment_prompt(
        production_id, segment_id, {'use_ai': True, '_automation': True})

    assert len(prompts) == 2
    assert 'PRE-RENDER PROMPT QUALITY REPAIR' in prompts[1]
    assert 'Replace the cut with one continuous camera move.' in prompts[1]
    assert result['prompt_quality']['status'] == 'passed'
    assert result['prompt_quality']['attempts'] == 1
    assert result['prompt_quality']['repairs'] == [
        'The generated prompt contains one internal cut.']
    assert saved[-1][-1] == result['prompt_quality']


def test_prompt_fast_mode_skips_review_and_repair(server, monkeypatch):
    module, _client, _fake = server
    production_id, segment_id = str(uuid.uuid4()), str(uuid.uuid4())
    segment = {
        'id': segment_id, 'index': 1, 'duration': 10, 'status': 'ready',
        'prompt_direction': '',
    }
    production = {
        'id': production_id, 'language': 'en', 'prompt_version': 'continuity_director',
        'auto_prompt_repair': False, 'automation': {}, 'segments': [segment],
    }
    project = new_project()
    prompts, saved = [], []

    class Manager:
        def list(self):
            return []

        def assert_active(self, _ident):
            return copy.deepcopy(production)

        def materialise(self, _ident, _segment_id, **_kwargs):
            return {'production': copy.deepcopy(production), 'project': copy.deepcopy(project)}

        def set_segment_prompt(self, *args):
            saved.append(args)
            return copy.deepcopy(production)

    class Planner:
        def propose_plan(self, _model, _project, instructions, _persona):
            prompts.append(instructions)
            return {}

    from backend import prompt_quality
    monkeypatch.setattr(module, 'production_manager', lambda: Manager())
    monkeypatch.setattr(module, 'client', lambda: Planner())
    monkeypatch.setattr(module.RESOURCES, 'run_ai', lambda model, operation: operation(model))
    monkeypatch.setitem(module.SETTINGS, 'ai_memory_mode', 'staged')
    monkeypatch.setattr(module, 'save_project', lambda candidate: None)
    monkeypatch.setattr(module, 'merge_plan', lambda baseline, _proposal: copy.deepcopy(baseline))
    monkeypatch.setattr(module, '_production_prompt_instructions', lambda *_args: 'Build one shot.')
    monkeypatch.setattr(module, '_localise_candidate_for_h3', lambda _lm, _model, candidate: (
        candidate, {'valid': True, 'issues': [], 'prompt': 'fast prompt'}))
    monkeypatch.setattr(prompt_quality, 'review_generated_plan',
                        lambda *_args, **_kwargs: (_ for _ in ()).throw(
                            AssertionError('fast mode must not review the generated plan')))
    monkeypatch.setattr(prompt_quality, 'review_compiled_prompt',
                        lambda *_args, **_kwargs: (_ for _ in ()).throw(
                            AssertionError('fast mode must not review the compiled prompt')))

    result = module.production_segment_prompt(
        production_id, segment_id, {'use_ai': True, '_automation': True})

    assert len(prompts) == 1
    assert result['compiled']['prompt'] == 'fast prompt'
    assert result['prompt_quality'] is None
    assert saved[-1][-1] is None

    from backend import compiler
    monkeypatch.setattr(compiler, 'compile_project', lambda _candidate: {
        'valid': True, 'issues': [], 'prompt': 'compiled fast prompt'})
    compiled_result = module.production_segment_prompt(
        production_id, segment_id, {'use_ai': False, '_automation': True})
    assert compiled_result['compiled']['valid'] is True
    assert compiled_result['prompt_quality'] is None
    assert saved[-1][-1] is None


def test_production_prompt_repairs_duplicate_speech_without_another_llm_call(server, monkeypatch):
    module, _client, _fake = server
    production_id, segment_id = str(uuid.uuid4()), str(uuid.uuid4())
    segment = {'id': segment_id, 'index': 13, 'duration': 5, 'status': 'ready',
               'prompt_direction': ''}
    production = {'id': production_id, 'language': 'en',
                  'prompt_version': 'continuity_director', 'auto_prompt_repair': True, 'automation': {},
                  'segments': [segment]}
    project = new_project()
    prompts, saved = [], []

    class Manager:
        def list(self):
            return []
        def assert_active(self, _ident):
            return copy.deepcopy(production)
        def materialise(self, _ident, _segment_id, **_kwargs):
            return {'production': copy.deepcopy(production), 'project': copy.deepcopy(project)}
        def set_segment_prompt(self, *args):
            saved.append(args)
            return copy.deepcopy(production)

    class Planner:
        def propose_plan(self, _model, _project, instructions, _persona):
            prompts.append(instructions)
            return {}

    failed = {'status': 'failed', 'attempts': 0, 'issues': [{
        'severity': 'error', 'code': 'unstructured_speech_event',
        'message': 'Non-dialogue direction repeats a phone line.',
        'repair_instruction': 'Bind it to structured dialogue.', 'repairable': True,
    }], 'repairs': [], 'prompt_sha256': '', 'checked_at': 0}
    passed = {'status': 'passed', 'attempts': 0,
              'issues': [{'severity': 'warning', 'code': 'dense_generated_action',
                          'message': 'Action dense.', 'repair_instruction': 'Review.',
                          'repairable': True}],
              'repairs': [], 'prompt_sha256': '', 'checked_at': 0}
    reviews = iter((copy.deepcopy(failed), copy.deepcopy(passed)))
    from backend import prompt_quality
    monkeypatch.setattr(module, 'production_manager', lambda: Manager())
    monkeypatch.setattr(module, 'client', lambda: Planner())
    monkeypatch.setattr(module.RESOURCES, 'run_ai', lambda model, operation: operation(model))
    monkeypatch.setitem(module.SETTINGS, 'ai_memory_mode', 'staged')
    monkeypatch.setattr(module, 'save_project', lambda candidate: None)
    monkeypatch.setattr(module, 'merge_plan', lambda baseline, _proposal: copy.deepcopy(baseline))
    monkeypatch.setattr(module, '_production_prompt_instructions', lambda *_args: 'Build one shot.')
    monkeypatch.setattr(module, '_localise_candidate_for_h3', lambda _lm, _model, candidate: (
        candidate, {'valid': True, 'issues': [], 'prompt': 'quality checked prompt'}))
    monkeypatch.setattr(prompt_quality, 'review_generated_plan',
                        lambda *_args: copy.deepcopy(next(reviews)))
    monkeypatch.setattr(prompt_quality, 'review_compiled_prompt', lambda *_args, **kwargs: {
        'status': 'passed', 'attempts': kwargs.get('attempts', 0), 'issues': [],
        'repairs': [], 'prompt_sha256': '', 'checked_at': 0,
    })

    result = module.production_segment_prompt(
        production_id, segment_id, {'use_ai': True, '_automation': True})

    assert len(prompts) == 1
    assert result['prompt_quality']['status'] == 'passed'
    assert result['prompt_quality']['attempts'] == 1
    assert saved[-1][-1] == result['prompt_quality']


def test_production_prompt_falls_back_to_locked_scene_after_two_bad_repairs(server, monkeypatch):
    module, _client, _fake = server
    production_id, segment_id = str(uuid.uuid4()), str(uuid.uuid4())
    segment = {'id': segment_id, 'index': 1, 'duration': 10, 'status': 'ready',
               'prompt_direction': ''}
    production = {'id': production_id, 'language': 'en',
                  'prompt_version': 'continuity_director', 'auto_prompt_repair': True, 'automation': {},
                  'segments': [segment]}
    project = new_project()
    project['duration'] = 10
    project['shots'][0]['duration'] = 10
    prompts, saved = [], []

    class Manager:
        def list(self):
            return []
        def assert_active(self, _ident):
            return copy.deepcopy(production)
        def materialise(self, _ident, _segment_id, **_kwargs):
            return {'production': copy.deepcopy(production), 'project': copy.deepcopy(project)}
        def set_segment_prompt(self, *args):
            saved.append(args)
            return copy.deepcopy(production)

    class Planner:
        def propose_plan(self, _model, _project, instructions, _persona):
            prompts.append(instructions)
            return {}

    failed = {
        'status': 'failed', 'attempts': 0,
        'issues': [{'severity': 'error', 'code': 'multiple_camera_views',
                    'message': 'The generated prompt names two camera views.',
                    'repair_instruction': 'Use one camera setup.', 'repairable': True}],
        'repairs': [], 'prompt_sha256': '', 'checked_at': 0,
    }
    passed = {'status': 'passed', 'attempts': 0,
              'issues': [{'severity': 'warning', 'code': 'dense_generated_action',
                          'message': 'The base scene is action dense.',
                          'repair_instruction': 'Review the result.', 'repairable': True}],
              'repairs': [], 'prompt_sha256': '', 'checked_at': 0}
    reviews = iter((copy.deepcopy(failed), copy.deepcopy(failed), copy.deepcopy(failed),
                    copy.deepcopy(passed)))
    from backend import prompt_quality
    monkeypatch.setattr(module, 'production_manager', lambda: Manager())
    monkeypatch.setattr(module, 'client', lambda: Planner())
    monkeypatch.setattr(module.RESOURCES, 'run_ai', lambda model, operation: operation(model))
    monkeypatch.setitem(module.SETTINGS, 'ai_memory_mode', 'staged')
    monkeypatch.setattr(module, 'save_project', lambda candidate: None)
    monkeypatch.setattr(module, 'merge_plan', lambda baseline, _proposal: copy.deepcopy(baseline))
    monkeypatch.setattr(module, '_production_prompt_instructions', lambda *_args: 'Build one shot.')
    monkeypatch.setattr(module, '_localise_candidate_for_h3', lambda _lm, _model, candidate: (
        candidate, {'valid': True, 'issues': [], 'prompt': 'quality checked prompt'}))
    monkeypatch.setattr(prompt_quality, 'review_generated_plan',
                        lambda *_args: copy.deepcopy(next(reviews)))
    monkeypatch.setattr(prompt_quality, 'review_compiled_prompt', lambda *_args, **kwargs: {
        'status': 'passed', 'attempts': kwargs.get('attempts', 0), 'issues': [],
        'repairs': [], 'prompt_sha256': '', 'checked_at': 0,
    })

    result = module.production_segment_prompt(
        production_id, segment_id, {'use_ai': True, '_automation': True})

    assert len(prompts) == 3
    assert result['prompt_quality']['status'] == 'passed'
    assert result['prompt_quality']['attempts'] == 2
    assert saved[-1][-1] == result['prompt_quality']


def test_upscale_handoff_uses_resolved_scene_and_requires_session(server, monkeypatch, tmp_path):
    module, client, _ = server
    from backend import upscale_adapter
    opened = []
    run_id = str(uuid.uuid4()); source = tmp_path / 'scene.mp4'
    monkeypatch.setattr(module, 'scene_video_path', lambda rid: source if rid == run_id else None)
    monkeypatch.setattr(upscale_adapter, 'open_gui', lambda path: opened.append(path) or {'processing_started': False})
    assert client.post('/api/integrations/upscale/open', json={'run_id': run_id}).status_code == 403
    assert not opened
    response = client.post('/api/integrations/upscale/open', json={'run_id': run_id}, headers=auth(module))
    assert response.status_code == 200 and response.json()['processing_started'] is False
    assert opened == [source]
    assert client.post('/api/integrations/upscale/open', json={'path': 'arbitrary.exe'}, headers=auth(module)).status_code == 400


def test_stable_game_system_available_without_starting_inference(server):
    _, client, fake = server
    response = client.get('/api/game/system')
    assert response.status_code == 200 and 'identity' in response.json()['text'].lower()
    assert not fake.loads


def test_file_locations_describe_portable_storage(server, monkeypatch, tmp_path):
    module, client, _ = server
    monkeypatch.delenv('H3_STUDIO_COMFY_OUTPUT', raising=False)
    result = client.get('/api/files')
    assert result.status_code == 200
    locations = {item['id']: item for item in result.json()['locations']}
    assert set(locations) == {'examples', 'projects', 'exports', 'videos', 'production-films', 'series-films'}
    assert locations['projects']['path'] == str(module.DATA)
    assert locations['exports']['path'] == str(module.DATA / 'exports')
    assert locations['projects']['available'] is True
    assert locations['videos']['path'] == str(module.DATA / 'video_runs')
    assert locations['production-films']['path'] == str(module.DATA / 'production_films')
    assert locations['series-films']['path'] == str(module.DATA / 'series_films')
    assert locations['examples']['path'] == str(module.ROOT / 'demo')
    monkeypatch.setenv('H3_STUDIO_COMFY_OUTPUT', str(tmp_path / 'comfy-output'))
    configured = {item['id']: item for item in client.get('/api/files').json()['locations']}
    assert configured['comfy-videos']['path'] == str(tmp_path / 'comfy-output' / 'h3_prompt_studio')
    assert configured['comfy-states']['path'] == str(tmp_path / 'comfy-output' / 'mmh3')
    assert 'browser' in locations['exports']['description']


def test_video_library_maps_script_episode_and_adopted_take(server, monkeypatch):
    module, client, _ = server
    series_id, production_id, segment_id, project_id, run_id = (str(uuid.uuid4()) for _ in range(5))
    production = {
        'id': production_id, 'title': 'Episode part B', 'current_episode': 2,
        'auto_merge': True, 'timings': {},
        'segments': [{'id': segment_id, 'index': 1, 'title': 'Arrival',
                      'project_id': project_id, 'status': 'ready',
                      'selected_video_run_id': run_id}],
    }
    run = {'id': run_id, 'project_id': project_id, 'operation': 'video',
           'status': 'succeeded', 'video_url': f'/api/video/{run_id}',
           'scene_video_url': f'/api/video/{run_id}?scene=1', 'duration': 10,
           'seed': 27, 'width': 1344, 'height': 768}

    class Series:
        def list(self):
            return [{'id': series_id, 'title': 'The Story'}]
        def get(self, _ident):
            return {'id': series_id, 'title': 'The Story', 'episodes': [
                {'index': 2, 'title': 'Return', 'production_ids': [production_id]}]}

    class Productions:
        def list(self):
            return [{'id': production_id, 'title': production['title']}]
        def get(self, _ident):
            return copy.deepcopy(production)

    class Videos:
        def list(self):
            return [copy.deepcopy(run)]

    monkeypatch.setattr(module, 'series_manager', lambda: Series())
    monkeypatch.setattr(module, 'production_manager', lambda: Productions())
    monkeypatch.setattr(module, 'video_manager', lambda: Videos())
    response = client.get('/api/video-library')
    assert response.status_code == 200
    result = response.json()
    assert result['ready_count'] == result['video_count'] == 1
    assert result['scripts'][0]['episodes'][0]['production_ids'] == [production_id]
    item = result['videos'][0]
    assert item['selected']['id'] == run_id
    assert item['memberships'] == [{'series_id': series_id, 'series_title': 'The Story',
                                    'episode_index': 2, 'episode_title': 'Return',
                                    'part_index': 1}]


def test_video_library_selection_merge_preserves_order_and_validates_runs(server, monkeypatch, tmp_path):
    module, _client, _ = server
    run_ids = [str(uuid.uuid4()), str(uuid.uuid4())]
    sources = {ident: tmp_path / f'{ident}.mp4' for ident in run_ids}
    records = {ident: {'id': ident, 'project_id': str(uuid.uuid4()), 'operation': 'video',
                       'status': 'succeeded', 'video_url': f'/api/video/{ident}',
                       'width': 1344, 'height': 768} for ident in run_ids}
    normalized, concatenated = [], []

    class Videos:
        def get(self, ident):
            return copy.deepcopy(records[ident])

    def normalize(source, target, width, height):
        normalized.append((source, target.name, width, height))
        return target

    def concatenate(files, output):
        concatenated.append([path.name for path in files])
        output.write_bytes(b'video')

    monkeypatch.setattr(module, 'video_manager', lambda: Videos())
    monkeypatch.setattr(module, 'scene_video_path', lambda ident: sources[ident])
    monkeypatch.setattr(module, '_normalize_series_file', normalize)
    monkeypatch.setattr(module, '_concat_series_files', concatenate)
    signature, output = module.build_video_library_film(run_ids)
    assert output.is_file() and len(signature) == 20
    assert [item[0] for item in normalized] == [sources[run_ids[0]], sources[run_ids[1]]]
    assert concatenated == [[f'clip-001-{run_ids[0]}-1344x768.mp4',
                             f'clip-002-{run_ids[1]}-1344x768.mp4']]
    with pytest.raises(ValueError, match='only once'):
        module.build_video_library_film([run_ids[0], run_ids[0]])


def test_open_folder_uses_only_known_absolute_path_and_requires_session(server, monkeypatch):
    module, client, _ = server
    opened = []
    monkeypatch.setattr(module.os, 'startfile', lambda path: opened.append(path), raising=False)
    assert client.post('/api/files/open', json={'id': 'exports'}).status_code == 403
    bridge = {'X-H3-Bridge': module.BRIDGE_TOKEN, 'Origin': 'http://127.0.0.1:8010'}
    assert client.post('/api/files/open', headers=bridge, json={'id': 'exports'}).status_code == 403
    assert opened == []
    result = client.post('/api/files/open', headers=auth(module), json={'id': 'exports'})
    assert result.status_code == 200
    assert result.json()['opened'] is True
    assert opened == [str((module.DATA / 'exports').resolve())]


@pytest.mark.parametrize('body', [{}, {'id': '../projects'}, {'id': 'C:\\Windows'},
                                    {'id': 'exports', 'path': 'C:\\Windows'}, {'id': []}])
def test_open_folder_rejects_paths_unknown_ids_and_extra_fields(server, monkeypatch, body):
    module, client, _ = server
    monkeypatch.setattr(module.os, 'startfile', denied, raising=False)
    assert client.post('/api/files/open', headers=auth(module), json=body).status_code == 400


def test_missing_output_folder_does_not_open_or_create_it(server, monkeypatch, tmp_path):
    module, client, _ = server
    monkeypatch.setattr(module, 'ROOT', tmp_path / 'portable-studio')
    monkeypatch.setattr(module.os, 'startfile', denied, raising=False)
    result = client.post('/api/files/open', headers=auth(module), json={'id': 'examples'})
    assert result.status_code == 404
    assert not module.ROOT.exists()


def test_folder_open_failure_keeps_manual_path_available(server, monkeypatch):
    module, client, _ = server
    def fail(path):
        raise OSError('File Explorer unavailable')
    monkeypatch.setattr(module.os, 'startfile', fail, raising=False)
    result = client.post('/api/files/open', headers=auth(module), json={'id': 'projects'})
    assert result.status_code == 409
    assert 'manually' in result.json()['detail']


def test_system_prompt_export_modes_and_invalid_inputs(server):
    module, client, _ = server
    ref = client.get('/api/system-prompt?persona=product&mode=ref2va')
    first_last = client.get('/api/system-prompt?persona=product&mode=fl2va')
    assert ref.status_code == first_last.status_code == 200
    assert ref.json()['prompt'] != first_last.json()['prompt']
    assert 'product' in ref.json()['prompt'].lower()
    assert client.get('/api/system-prompt?persona=unknown').status_code == 400
    assert client.get('/api/system-prompt?mode=unknown').status_code == 400


def png():
    data = io.BytesIO()
    Image.new("RGB", (96, 64), "navy").save(data, "PNG")
    return data.getvalue()


def upload(module, client):
    response = client.post("/api/assets", headers=auth(module), files={"file": ("portrait.png", png(), "image/png")})
    assert response.status_code == 200
    return response.json()


def saved_project(module, client):
    p = client.post("/api/projects/new", headers=auth(module)).json()
    a = upload(module, client)
    a.update(semantic_role="face", description="User supplied facts", approved_observation="Approved image detail", observation="Unapproved detail")
    sid = str(uuid.uuid4())
    p["assets"] = [a]
    p["subjects"] = [{"id": sid, "name": "Narrator", "description": "", "asset_ids": [a["id"]]}]
    p["story"] = {"text": "Locked original story", "locked": True}
    p["shots"][0].update(action="A light moves slowly.", visible_subject_ids=[], offscreen_subject_ids=[sid],
                          dialogue=[dict(id=str(uuid.uuid4()), speaker_id=sid, language="Albanian", text="  Përshëndetje!\nExact words.  ", locked=True, delivery="softly")])
    assert client.post("/api/projects", headers=auth(module), json=p).status_code == 200
    return p


def test_bootstrap_storage_security_headers_and_history(server):
    module, client, _ = server
    boot = client.get("/api/bootstrap")
    assert boot.status_code == 200 and boot.json()["token"] == module.TOKEN
    assert boot.headers["cache-control"] == "no-store"
    assert boot.headers["x-content-type-options"] == "nosniff"
    p = saved_project(module, client)
    p["title"] = "Saved locally"
    assert client.post("/api/projects", headers=auth(module), json=p).status_code == 200
    assert client.get("/api/projects/" + p["id"]).json() == p
    assert list((module.DATA / "history" / p["id"]).glob("*.json"))
    assert str(module.DATA).startswith(str(module.DATA.parent))


@pytest.mark.parametrize("headers", [{}, {"X-H3-Token": "wrong"}, {"X-H3-Bridge": "wrong"}])
def test_mutations_require_session_token(server, headers):
    _, client, _ = server
    assert client.post("/api/projects/new", headers=headers).status_code == 403


@pytest.mark.parametrize("headers", [{"Host": "evil.example"}, {"Origin": "https://evil.example"}, {"Origin": "http://127.0.0.1:9999"}])
def test_host_and_origin_boundary(server, headers):
    module, client, _ = server
    assert client.get("/api/bootstrap", headers=headers).status_code == 403
    assert client.post("/api/projects/new", headers={**auth(module), **headers}).status_code == 403


def test_bridge_token_has_only_prepare_h3_scope(server):
    module, client, _ = server
    headers = {"X-H3-Bridge": module.BRIDGE_TOKEN, "Origin": "http://127.0.0.1:8010"}
    assert client.post("/api/gpu/prepare-h3", headers=headers, json={}).status_code == 200
    assert client.get('/api/bootstrap', headers=headers).status_code == 403
    for path, body in [("/api/projects/new", {}), ("/api/settings", {}), ("/api/assets/from-data", {}), ("/api/compile", {})]:
        assert client.post(path, headers=headers, json=body).status_code == 403


def test_images_reencoded_and_metadata_is_local(server):
    module, client, _ = server
    a = upload(module, client)
    assert a["media_type"] == "image" and a["filename"] == "source.png"
    assert (a["width"], a["height"]) == (96, 64)
    image = client.get(f"/api/assets/{a['id']}/source")
    assert image.status_code == 200 and image.content.startswith(b"\x89PNG")
    with Image.open(io.BytesIO(image.content)) as im:
        assert im.mode == "RGB"
    assert client.get(f"/api/assets/{a['id']}/thumbnail").status_code == 200
    assert client.post("/api/assets", headers=auth(module), files={"file": ("bad.png", b"not an image", "image/png")}).status_code == 400
    assert client.post("/api/assets", headers=auth(module), files={"file": ("script.svg", b'<svg onload="alert(1)"/>', "image/svg+xml")}).status_code == 400


def test_data_url_accepts_real_images_and_rejects_remote_or_invalid_data(server):
    module, client, _ = server
    data_url = "data:image/png;base64," + base64.b64encode(png()).decode()
    response = client.post("/api/assets/from-data", headers=auth(module), json={"data_url": data_url, "name": "From Comfy.png"})
    assert response.status_code == 200
    for bad in ("https://example.com/a.png", "file:///C:/secret.png", "data:image/png;base64,%%%", "data:text/html;base64,PHN2Zz4="):
        assert client.post("/api/assets/from-data", headers=auth(module), json={"data_url": bad}).status_code == 400


def test_mocked_media_probe_and_vision_refusal_for_audio(server, monkeypatch):
    module, client, _ = server
    monkeypatch.setattr(module, "media_probe", lambda p: {"streams": [{"codec_type": "audio"}], "format": {"duration": "4.0"}})
    response = client.post("/api/assets", headers=auth(module), files={"file": ("voice.wav", b"mock media bytes", "audio/wav")})
    assert response.status_code == 200 and response.json()["media_type"] == "audio"
    response = client.post("/api/ai/analyse", headers=auth(module), json={"asset": response.json()})
    assert response.status_code == 400 and "does not hear" in response.json()["detail"]


@pytest.mark.parametrize("kind,extension", [("image", "png"), ("audio", "wav"), ("video", "mp4")])
def test_studio_transfer_resolves_each_reference_media_type(tmp_path, monkeypatch, kind, extension):
    from backend import compiler, comfy_transfer

    monkeypatch.setenv("H3_STUDIO_DATA", str(tmp_path / "studio-data"))
    sys.modules.pop("backend.app", None)
    module = importlib.import_module("backend.app")
    project = new_project()
    project["mode"] = "ref2va"
    ident = str(uuid.uuid4())
    folder = module.DATA / "assets" / ident
    folder.mkdir(parents=True)
    source = folder / f"source.{extension}"
    source.write_bytes(b"test reference")
    metadata = folder / "metadata.json"
    metadata.write_text(json.dumps({"filename": source.name, "media_type": kind}), encoding="utf-8")
    monkeypatch.setattr(compiler, "compile_project", lambda _project: {"valid": True, "prompt": "Render"})

    def capture(_project, _prompt, _config, resolve_asset, **_template):
        return resolve_asset({"id": ident, "media_type": kind})

    monkeypatch.setattr(comfy_transfer, "build_transfer", capture)
    assert module.build_studio_transfer(project, "Render") == source.resolve()
    metadata.write_text(json.dumps({"filename": source.name, "media_type": "wrong"}), encoding="utf-8")
    with pytest.raises(ValueError, match="reference type does not match"):
        module.build_studio_transfer(project, "Render")
    metadata.write_text(json.dumps({"filename": "../outside", "media_type": kind}), encoding="utf-8")
    unused = folder.parent / "outside"
    unused.write_bytes(b"outside library asset folder")
    with pytest.raises(ValueError, match=f"{kind} reference file is not available"):
        module.build_studio_transfer(project, "Render")


def test_portable_roundtrip_rewrites_asset_ids_and_preserves_story_dialogue(server):
    module, client, _ = server
    p = saved_project(module, client)
    exported = client.get(f"/api/projects/{p['id']}/export")
    assert exported.status_code == 200
    with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
        assert "project.json" in archive.namelist()
        assert all(not name.startswith(("/", "..")) for name in archive.namelist())
    response = client.post("/api/projects/import", headers=auth(module), files={"file": ("film.h3studio.zip", exported.content, "application/zip")})
    assert response.status_code == 200
    restored = response.json()
    assert restored["id"] != p["id"]
    assert restored["assets"][0]["id"] != p["assets"][0]["id"]
    assert restored["subjects"][0]["asset_ids"] == [restored["assets"][0]["id"]]
    assert restored["subjects"][0]["id"] == p["subjects"][0]["id"]
    assert restored["story"] == p["story"] and restored["shots"] == p["shots"]
    assert restored["assets"][0]["approved_observation"] == "Approved image detail"
    assert client.post("/api/compile", headers=auth(module), json={"project": restored}).json()["valid"]


def test_portable_zip_cannot_escape_with_asset_filename(server):
    module, client, _ = server
    p = saved_project(module, client)
    aid = p["assets"][0]["id"]
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("project.json", json.dumps(p))
        archive.writestr(f"assets/{aid}/metadata.json", json.dumps({"filename": "../../outside.png", "name": "bad", "mime": "image/png"}))
        archive.writestr("outside.png", png())
    response = client.post("/api/projects/import", headers=auth(module), files={"file": ("bad.zip", data.getvalue(), "application/zip")})
    assert response.status_code == 400


def test_portable_import_rejects_image_disguised_as_audio(server):
    module, client, _ = server
    p = saved_project(module, client)
    exported = client.get(f"/api/projects/{p['id']}/export")
    data = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(exported.content)) as original, zipfile.ZipFile(data, 'w') as altered:
        for name in original.namelist():
            content = original.read(name)
            if name == 'project.json':
                payload = json.loads(content)
                payload['assets'][0].update(media_type='audio', role='reference_audio')
                content = json.dumps(payload).encode()
            altered.writestr(name, content)
    response = client.post('/api/projects/import', headers=auth(module), files={'file': ('wrong.zip', data.getvalue(), 'application/zip')})
    assert response.status_code == 400
    assert 'actual file' in response.json()['detail']
    assert not (module.DATA.parent / "outside.png").exists()


def test_json_import_remints_project_and_rejects_path_identifier(server):
    module, client, _ = server
    p = new_project()
    r = client.post("/api/projects/import", headers=auth(module), files={"file": ("p.json", json.dumps(p).encode(), "application/json")})
    assert r.status_code == 200 and r.json()["id"] != p["id"]
    p["id"] = "../../escape"
    assert client.post("/api/projects", headers=auth(module), json=p).status_code == 400


def shape_project():
    """A complete draft with no local media needed for structure-only checks."""
    p = new_project()
    aid, sid = str(uuid.uuid4()), str(uuid.uuid4())
    p['assets'] = [{'id': aid, 'name': 'Reference', 'media_type': 'image', 'role': 'reference_image',
                    'semantic_role': 'face', 'enabled': True, 'locked_order': False, 'description': '',
                    'observation': '', 'approved_observation': '', 'duration': None, 'width': 96, 'height': 64}]
    p['subjects'] = [{'id': sid, 'name': 'Subject', 'description': '', 'asset_ids': [aid]}]
    p['shots'][0]['visible_subject_ids'] = [sid]
    p['shots'][0]['dialogue'] = [{'id': str(uuid.uuid4()), 'speaker_id': sid, 'language': 'Albanian',
                                 'text': '  Përshëndetje!\nExact words.  ', 'delivery': '', 'locked': True}]
    return p


def set_shape_value(project, path, value):
    target = project
    for part in path[:-1]:
        target = target[part]
    target[path[-1]] = value


@pytest.mark.parametrize('path,value', [
    (('title',), {}), (('mode',), []), (('profile',), {}), (('aspect_ratio',), 16),
    (('authoring_mode',), True), (('soundscape',), {}), (('music',), []), (('custom_instructions',), False),
    (('duration',), '5'), (('duration',), True), (('story',), []), (('story', 'text'), {}),
    (('story', 'locked'), 'true'), (('style',), None), (('style', 'genre'), []),
    (('assets',), {}), (('assets', 0), None), (('assets', 0, 'id'), {}),
    (('assets', 0, 'name'), {}), (('assets', 0, 'media_type'), []), (('assets', 0, 'role'), {}),
    (('assets', 0, 'description'), []), (('assets', 0, 'observation'), {}),
    (('assets', 0, 'approved_observation'), []), (('assets', 0, 'enabled'), 'false'),
    (('assets', 0, 'audio_enabled'), 1), (('assets', 0, 'locked_order'), None),
    (('assets', 0, 'duration'), '3'), (('assets', 0, 'width'), True),
    (('subjects',), ''), (('subjects', 0), []), (('subjects', 0, 'name'), None),
    (('subjects', 0, 'description'), {}), (('subjects', 0, 'asset_ids'), 'id'),
    (('subjects', 0, 'asset_ids'), [{}]), (('shots',), []), (('shots', 0), None),
    (('shots', 0, 'duration'), '5'), (('shots', 0, 'duration'), False),
    (('shots', 0, 'camera'), []), (('shots', 0, 'camera', 'framing'), {}),
    (('shots', 0, 'action'), {}), (('shots', 0, 'setting'), []),
    (('shots', 0, 'visible_subject_ids'), None), (('shots', 0, 'offscreen_subject_ids'), [1]),
    (('shots', 0, 'dialogue'), 'Hello'), (('shots', 0, 'dialogue', 0), 'Hello'),
    (('shots', 0, 'dialogue', 0, 'speaker_id'), {}), (('shots', 0, 'dialogue', 0, 'text'), []),
    (('shots', 0, 'dialogue', 0, 'language'), {}), (('shots', 0, 'dialogue', 0, 'delivery'), []),
    (('shots', 0, 'dialogue', 0, 'locked'), 'true'), (('shots', 0, 'dialogue', 0, 'voiceover'), 1),
])
def test_project_shape_rejects_client_unrenderable_types(path, value):
    p = shape_project()
    set_shape_value(p, path, value)
    with pytest.raises(ValueError):
        check_project(p)


@pytest.mark.parametrize('version', [True, 1.0, '1', None, 2])
def test_project_shape_requires_integer_schema_version(version):
    p = new_project(); p['schema_version'] = version
    with pytest.raises(ValueError, match='version 1'):
        check_project(p)


@pytest.mark.parametrize('value', [float('nan'), float('inf'), -float('inf'), 10 ** 400])
def test_project_shape_rejects_numbers_the_client_cannot_represent_as_finite(value):
    p = new_project(); p['shots'][0]['duration'] = value
    with pytest.raises(ValueError, match='finite'):
        check_project(p)


def test_project_shape_accepts_drafts_without_modifying_facts_or_extensions():
    assert check_project(new_project())['shots']
    p = shape_project()
    p.update(mode='draft-mode', profile='draft-profile', duration=0)
    p['assets'][0].update(name='', role='draft-role', semantic_role='', duration=0)
    p['subjects'][0].update(name='', asset_ids=['missing-binding', 'missing-binding'])
    p['shots'][0].update(duration=-.5, visible_subject_ids=['missing-subject'], offscreen_subject_ids=['missing-subject'])
    p['shots'][0]['dialogue'][0]['speaker_id'] = ''
    p['shots'][0]['camera'] = {}
    p['comfy_source'] = {'node_id': '10', 'prompt': '  Exact source.\n', 'unknown_future_field': [1, 2]}
    p['extension'] = {'notes': ['preserved', {'value': True}]}
    original = copy.deepcopy(p)
    assert check_project(p) is p and p == original


def test_project_shape_preserves_optional_text_defaults_and_checks_values_if_present():
    p = shape_project()
    # These omissions are renderable and already have compiler defaults. Required
    # containers/arrays and values used with string/number methods are different.
    del p['subjects'][0]['description']
    del p['shots'][0]['dialogue'][0]['language']
    del p['shots'][0]['dialogue'][0]['delivery']
    del p['shots'][0]['action']
    assert check_project(p) is p
    for path in [('story', 'text'), ('shots', 0, 'duration'), ('shots', 0, 'dialogue'),
                 ('subjects', 0, 'asset_ids'), ('assets', 0, 'name')]:
        candidate = copy.deepcopy(p); target = candidate
        for part in path[:-1]: target = target[part]
        del target[path[-1]]
        with pytest.raises(ValueError): check_project(candidate)


@pytest.mark.parametrize('key,limit', [('assets', 200), ('subjects', 32), ('shots', 24)])
def test_project_shape_collection_limits(key, limit):
    p = shape_project(); template = copy.deepcopy(p[key][0])
    p[key] = [{**copy.deepcopy(template), 'id': str(uuid.uuid4())} for _ in range(limit)]
    assert check_project(p) is p
    p[key].append({**copy.deepcopy(template), 'id': str(uuid.uuid4())})
    with pytest.raises(ValueError, match=f'at most {limit}'):
        check_project(p)


@pytest.mark.parametrize('path,value', [
    (('story', 'text'), {}), (('shots', 0, 'duration'), '5'),
    (('shots', 0, 'camera'), []), (('shots', 0, 'dialogue'), 'Hello'),
    (('assets', 0, 'name'), {}), (('subjects', 0, 'asset_ids'), [{}]),
])
def test_malformed_save_and_json_or_zip_import_return_400_without_writes(server, path, value):
    module, client, _ = server
    good = saved_project(module, client); p = shape_project(); set_shape_value(p, path, value)
    files_before = sorted(str(path.relative_to(module.DATA)) for path in module.DATA.rglob('*') if path.is_file())
    assert client.post('/api/projects', headers=auth(module), json=p).status_code == 400
    encoded = json.dumps(p).encode()
    assert client.post('/api/projects/import', headers=auth(module), files={'file': ('bad.json', encoded, 'application/json')}).status_code == 400
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as archive:
        archive.writestr('project.json', encoded)
    assert client.post('/api/projects/import', headers=auth(module), files={'file': ('bad.zip', data.getvalue(), 'application/zip')}).status_code == 400
    assert client.get('/api/projects/' + good['id']).json() == good
    files_after = sorted(str(path.relative_to(module.DATA)) for path in module.DATA.rglob('*') if path.is_file())
    assert files_before == files_after


def test_editable_zero_duration_draft_saves_and_imports_with_compiler_feedback(server):
    module, client, _ = server
    p = new_project(); p['duration'] = 0; p['shots'][0]['duration'] = 0
    p['story']['text'] = '  Unfinished source story.\n'
    assert client.post('/api/projects', headers=auth(module), json=p).status_code == 200
    response = client.post('/api/projects/import', headers=auth(module), files={'file': ('draft.json', json.dumps(p).encode(), 'application/json')})
    assert response.status_code == 200
    imported = response.json()
    assert imported['duration'] == 0 and imported['shots'][0]['duration'] == 0 and imported['story'] == p['story']
    compiled = client.post('/api/compile', headers=auth(module), json={'project': imported})
    assert compiled.status_code == 200 and not compiled.json()['valid']
    assert 'invalid_duration' in {issue['code'] for issue in compiled.json()['issues']}


def test_plan_endpoint_keeps_all_source_facts_and_offscreen_dialogue(server, monkeypatch):
    module, client, fake = server
    p = saved_project(module, client)
    sid = p["subjects"][0]["id"]
    proposal = {"story": {"text": "HIJACK"}, "assets": [], "subjects": [], "duration": 99,
                "shots": [{"duration": 5, "action": "A slow light sweep.", "visible_subject_ids": [sid],
                           "dialogue": [{"text": "INVENTED"}]}]}
    monkeypatch.setattr(fake, "propose_plan", lambda *a: proposal, raising=False)
    monkeypatch.setattr(module.RESOURCES, "run_ai", lambda model, operation=None: operation("mock-loaded"))
    response = client.post("/api/ai/plan", headers=auth(module), json={"project": p})
    assert response.status_code == 200
    data = response.json(); candidate = data["candidate"]
    assert candidate["story"] == p["story"] and candidate["assets"] == p["assets"]
    assert candidate["subjects"] == p["subjects"] and candidate["duration"] == 5
    assert candidate["shots"][0]["dialogue"] == p["shots"][0]["dialogue"]
    assert candidate["shots"][0]["offscreen_subject_ids"] == [sid]
    assert candidate["shots"][0]["visible_subject_ids"] == []
    assert data["compiled"]["valid"]
    assert client.get("/api/projects/" + p["id"]).json() == p  # Proposal does not save itself.


def test_assist_protected_field_is_rejected_before_gpu(server, monkeypatch):
    module, client, _ = server
    p = saved_project(module, client)
    monkeypatch.setattr(module.RESOURCES, "run_ai", denied)
    for field in ("story", "dialogue", "asset_ids", "duration", "visible_subject_ids"):
        response = client.post("/api/ai/assist", headers=auth(module), json={"project": p, "shot_id": p["shots"][0]["id"], "field": field})
        assert response.status_code == 400


def test_assist_updates_only_allowed_field_without_saving(server, monkeypatch):
    module, client, fake = server
    p = saved_project(module, client)
    monkeypatch.setattr(fake, "assist", lambda *a: {"field": "action", "value": "A revised light movement.", "reason": "Clearer"}, raising=False)
    monkeypatch.setattr(module.RESOURCES, "run_ai", lambda model, operation=None: operation("mock-loaded"))
    response = client.post("/api/ai/assist", headers=auth(module), json={"project": p, "shot_id": p["shots"][0]["id"], "field": "action"})
    assert response.status_code == 200
    expected = copy.deepcopy(p); expected["shots"][0]["action"] = "A revised light movement."
    candidate = response.json()["candidate"]
    translation = candidate.pop("h3_prompt_translation")
    assert translation["target_language"] == p["production_language"]
    assert candidate == expected
    assert client.get("/api/projects/" + p["id"]).json() == p


def test_plan_rounding_cannot_create_negative_or_zero_final_shot():
    p = new_project()
    for weights in ([1, 1, 1, 1e-15], [1e-100, 1e100], [1] * 8):
        candidate = merge_plan(p, {"shots": [{"duration": v} for v in weights]})
        ds = [s["duration"] for s in candidate["shots"]]
        assert min(ds) >= .001 and round(sum(ds), 3) == p["duration"]
    for bad in (True, float("nan"), 0, -1, "five"):
        with pytest.raises(ValueError): merge_plan(p, {"shots": [{"duration": bad}]})


def test_plan_rejects_combining_opposite_retained_speaker_visibility():
    p = new_project(); sid = str(uuid.uuid4())
    p["subjects"] = [{"id": sid, "name": "Speaker", "asset_ids": []}]
    first = p["shots"][0]; first.update(duration=2, visible_subject_ids=[sid], dialogue=[{"id": "d1", "speaker_id": sid, "text": "One."}])
    second = copy.deepcopy(first); second.update(id=str(uuid.uuid4()), duration=3, visible_subject_ids=[], offscreen_subject_ids=[sid], dialogue=[{"id": "d2", "speaker_id": sid, "text": "Two."}])
    p["shots"].append(second)
    with pytest.raises(ValueError, match="different visible/off-screen"):
        merge_plan(p, {"shots": [{"duration": 5}]})


@pytest.mark.parametrize("field", ["story", "assets", "dialogue", "id", "duration", "visible_subject_ids"])
def test_assist_merge_allowlist(field):
    p = new_project()
    with pytest.raises(ValueError): merge_assist(p, p["shots"][0]["id"], field, "Injected")


def manager(fake=None):
    fake = fake or FakeLM()
    return resources.ResourceManager(lambda: {"comfy_urls": ["http://127.0.0.1:8010"], "context_length": 8192}, lambda: fake), fake


def response(url, data):
    return httpx.Response(200, json=data, request=httpx.Request("GET", url))


@pytest.mark.parametrize("running,pending", [(1, 0), (0, 1)])
def test_busy_comfy_refuses_load_and_does_not_free(monkeypatch, running, pending):
    rm, lm = manager()
    monkeypatch.setattr(httpx, "get", lambda url, **kw: response(url, {"queue_running": [1] * running, "queue_pending": [1] * pending}))
    with pytest.raises(resources.ResourceError, match="running or queued"):
        rm.run_ai("vision")
    assert lm.loads == [] and not rm.lock.locked()


class FakeClock:
    def __init__(self): self.now = 0; self.sleeps = []
    def monotonic(self): return self.now
    def sleep(self, seconds): self.now += seconds; self.sleeps.append(seconds)


def test_deferred_comfy_free_waits_for_memory_then_loads(monkeypatch):
    rm, lm = manager(); clock = FakeClock(); freed = []
    monkeypatch.setattr(httpx, "get", lambda url, **kw: response(url, {"queue_running": [], "queue_pending": []}))
    monkeypatch.setattr(httpx, "post", lambda url, **kw: (freed.append((url, kw["json"])) or response(url, {})))
    memory = iter([24000, 23000, 3000, 3000])
    monkeypatch.setattr(resources, "gpu_snapshot", lambda: {"used_mib": next(memory, 3000)})
    monkeypatch.setattr(resources.time, "monotonic", clock.monotonic)
    monkeypatch.setattr(resources.time, "sleep", clock.sleep)
    result = rm.run_ai("vision")
    assert result["ready"] and lm.loads == [("vision", {"context_length": 8192})]
    assert freed == [("http://127.0.0.1:8010/free", {"unload_models": True, "free_memory": True})]
    assert clock.now >= 2.25 and rm.stage == "AI ready"


def test_large_windows_gpu_desktop_baseline_allows_verified_comfy_release(monkeypatch):
    rm, lm = manager(); clock = FakeClock(); freed = []
    monkeypatch.setattr(httpx, "get", lambda url, **kw: response(url, {"queue_running": [], "queue_pending": []}))
    monkeypatch.setattr(httpx, "post", lambda url, **kw: (freed.append(url) or response(url, {})))
    monkeypatch.setattr(resources, "gpu_snapshot", lambda: {
        "used_mib": 11300, "free_mib": 21307, "total_mib": 32607, "name": "RTX 5090"})
    monkeypatch.setattr(resources.time, "monotonic", clock.monotonic)
    monkeypatch.setattr(resources.time, "sleep", clock.sleep)

    result = rm.run_ai("vision")

    assert result["ready"] and lm.loads == [("vision", {"context_length": 8192})]
    assert rm.comfy_kind == "empty" and rm.comfy_idle_memory_mib == 11300
    assert freed == ["http://127.0.0.1:8010/free"]


def test_unverified_deferred_free_times_out_without_loading(monkeypatch):
    rm, lm = manager(); clock = FakeClock()
    monkeypatch.setattr(httpx, "get", lambda url, **kw: response(url, {"queue_running": [], "queue_pending": []}))
    monkeypatch.setattr(httpx, "post", lambda url, **kw: response(url, {}))
    monkeypatch.setattr(resources, "gpu_snapshot", lambda: {
        "used_mib": 23000, "free_mib": 9000, "total_mib": 32000, "name": "GPU"})
    monkeypatch.setattr(resources.time, "monotonic", clock.monotonic)
    monkeypatch.setattr(resources.time, "sleep", clock.sleep)
    with pytest.raises(resources.ResourceError, match="could not be verified"):
        rm.run_ai("vision")
    assert not lm.loads and not rm.lock.locked()


def test_new_comfy_job_during_release_prevents_lm_load(monkeypatch):
    rm, lm = manager(); calls = []
    def get(url, **kw):
        calls.append(url)
        return response(url, {"queue_running": [] if len(calls) == 1 else [1], "queue_pending": []})
    monkeypatch.setattr(httpx, "get", get)
    monkeypatch.setattr(httpx, "post", lambda url, **kw: response(url, {}))
    monkeypatch.setattr(resources, "gpu_snapshot", lambda: {"used_mib": 23000})
    monkeypatch.setattr(resources.time, "sleep", lambda s: None)
    with pytest.raises(resources.ResourceError, match="running or queued"):
        rm.run_ai("vision")
    assert lm.loads == []


def test_prepare_h3_does_not_demand_h3_unload_when_no_lm(monkeypatch):
    rm, lm = manager()
    monkeypatch.setattr(httpx, 'get', lambda url, **kw: response(url, {'queue_running': [], 'queue_pending': []}))
    monkeypatch.setattr(resources, "gpu_snapshot", lambda: {"used_mib": 23600})
    monkeypatch.setattr(resources.time, "sleep", denied)
    result = rm.prepare_h3()
    assert result["ready"] and lm.unloads == [] and rm.stage == "H3 ready"


def test_prepare_h3_unloads_only_owned_instance_and_serializes(monkeypatch):
    lm = FakeLM([{"id": "owned", "model_key": "vision"}]); rm, _ = manager(lm)
    monkeypatch.setattr(httpx, 'get', lambda url, **kw: response(url, {'queue_running': [], 'queue_pending': []}))
    rm.instance_id = "owned"; rm.model_key = "vision"
    snapshots = iter([6000, 2000, 2000])
    monkeypatch.setattr(resources, "gpu_snapshot", lambda: {"used_mib": next(snapshots, 2000)})
    assert rm.prepare_h3()["ready"] and lm.unloads == ["owned"]
    rm.lock.acquire()
    try:
        with pytest.raises(resources.ResourceError): rm.prepare_h3()
        with pytest.raises(resources.ResourceError): rm.run_ai("vision")
    finally: rm.lock.release()


def test_prepare_h3_refuses_other_loaded_model(monkeypatch):
    rm, lm = manager(FakeLM([{"id": "foreign", "model_key": "other"}]))
    monkeypatch.setattr(httpx, 'get', lambda url, **kw: response(url, {'queue_running': [], 'queue_pending': []}))
    monkeypatch.setattr(resources, "gpu_snapshot", lambda: {"used_mib": 10000})
    with pytest.raises(resources.ResourceError, match="outside this Studio"):
        rm.prepare_h3()
    assert lm.unloads == []


def test_closed_comfy_does_not_allow_loading_into_occupied_gpu(monkeypatch):
    rm, lm = manager()
    monkeypatch.setattr(rm, 'queues', lambda: [])
    monkeypatch.setattr(resources, 'gpu_snapshot', lambda: {'used_mib': 23000})
    with pytest.raises(resources.ResourceError, match='occupied by another process'):
        rm.run_ai('vision')
    assert lm.loads == []


def test_owned_large_ai_repeat_uses_fixed_baseline_after_comfy_free(monkeypatch):
    rm, lm = manager(FakeLM([{'id': 'owned', 'model_key': 'vision'}]))
    rm.instance_id = rm.baseline_instance_id = 'owned'
    rm.model_key = 'vision'; rm.ai_idle_memory_mib = 9200
    clock = FakeClock(); freed = []
    monkeypatch.setattr(httpx, 'get', lambda url, **kw: response(url, {'queue_running': [], 'queue_pending': []}))
    monkeypatch.setattr(httpx, 'post', lambda url, **kw: (freed.append(url) or response(url, {})))
    monkeypatch.setattr(resources, 'gpu_snapshot', lambda: {'used_mib': 9700})
    monkeypatch.setattr(resources.time, 'monotonic', clock.monotonic)
    monkeypatch.setattr(resources.time, 'sleep', clock.sleep)
    assert rm.run_ai('vision')['ready']
    assert lm.loads == lm.unloads == []
    assert freed == ['http://127.0.0.1:8010/free'] and clock.now == 1.25
    assert rm.ai_idle_memory_mib == 9200  # Never grow the allowance after inference.


def test_owned_ai_baseline_does_not_ignore_resident_h3(monkeypatch):
    rm, lm = manager(FakeLM([{'id': 'owned', 'model_key': 'vision'}]))
    rm.instance_id = rm.baseline_instance_id = 'owned'
    rm.model_key = 'vision'; rm.ai_idle_memory_mib = 9200
    clock = FakeClock()
    monkeypatch.setattr(httpx, 'get', lambda url, **kw: response(url, {'queue_running': [], 'queue_pending': []}))
    monkeypatch.setattr(httpx, 'post', lambda url, **kw: response(url, {}))
    monkeypatch.setattr(resources, 'gpu_snapshot', lambda: {'used_mib': 21000})
    monkeypatch.setattr(resources.time, 'monotonic', clock.monotonic)
    monkeypatch.setattr(resources.time, 'sleep', clock.sleep)
    with pytest.raises(resources.ResourceError, match='could not be verified'):
        rm.run_ai('vision')
    assert lm.loads == lm.unloads == [] and rm.ai_idle_memory_mib == 9200


def test_unowned_matching_model_with_online_comfy_is_left_untouched(monkeypatch):
    rm, lm = manager(FakeLM([{'id': 'foreign-same-model', 'model_key': 'vision'}]))
    monkeypatch.setattr(httpx, 'get', lambda url, **kw: response(url, {'queue_running': [], 'queue_pending': []}))
    monkeypatch.setattr(httpx, 'post', lambda url, **kw: response(url, {}))
    monkeypatch.setattr(resources.time, 'sleep', lambda seconds: None)
    memory = iter([1000, 1000, 9400, 9400])
    monkeypatch.setattr(resources, 'gpu_snapshot', lambda: {'used_mib': next(memory, 9400)})
    with pytest.raises(resources.ResourceError, match='outside this Studio'):
        rm.run_ai('vision')
    assert lm.loads == lm.unloads == []


def test_closed_comfy_adoption_does_not_invent_a_memory_baseline(monkeypatch):
    rm, lm = manager(FakeLM([{'id': 'user-owned', 'model_key': 'vision'}]))
    monkeypatch.setattr(rm, 'queues', lambda: [])
    monkeypatch.setattr(resources, 'gpu_snapshot', lambda: {'used_mib': 12500})
    with pytest.raises(resources.ResourceError, match='outside this Studio'):
        rm.run_ai('vision')
    assert rm.instance_id is None and rm.ai_idle_memory_mib is None
    assert rm.baseline_instance_id is None and lm.loads == lm.unloads == []


def test_stale_baseline_cannot_be_applied_to_another_instance(monkeypatch):
    rm, lm = manager(FakeLM([{'id': 'new-instance', 'model_key': 'vision'}]))
    rm.instance_id = rm.baseline_instance_id = 'old-instance'
    rm.model_key = 'vision'; rm.ai_idle_memory_mib = 16000
    monkeypatch.setattr(httpx, 'get', lambda url, **kw: response(url, {'queue_running': [], 'queue_pending': []}))
    monkeypatch.setattr(httpx, 'post', lambda url, **kw: response(url, {}))
    clock = FakeClock()
    monkeypatch.setattr(resources.time, 'monotonic', clock.monotonic)
    monkeypatch.setattr(resources.time, 'sleep', clock.sleep)
    monkeypatch.setattr(resources, 'gpu_snapshot', lambda: {'used_mib': 12000})
    with pytest.raises(resources.ResourceError, match='outside this Studio'):
        rm.run_ai('vision')
    assert lm.unloads == lm.loads == []
    assert rm.ai_idle_memory_mib is None and rm.baseline_instance_id is None


def test_unload_clears_owned_memory_baseline(monkeypatch):
    rm, lm = manager(FakeLM([{'id': 'owned', 'model_key': 'vision'}]))
    monkeypatch.setattr(httpx, 'get', lambda url, **kw: response(url, {'queue_running': [], 'queue_pending': []}))
    rm.instance_id = rm.baseline_instance_id = 'owned'
    rm.model_key = 'vision'; rm.ai_idle_memory_mib = 9200
    monkeypatch.setattr(resources, 'gpu_snapshot', lambda: {'used_mib': 1000})
    assert rm.prepare_h3()['ready']
    assert rm.ai_idle_memory_mib is None and rm.baseline_instance_id is None


@pytest.mark.parametrize("url", ["https://127.0.0.1:1234", "http://evil.example:1234", "file:///tmp/a", "http://u:p@127.0.0.1:1234", "http://localhost:1234/?remote=1", "http://localhost"])
def test_local_url_rejects_remote_or_ambiguous_endpoints(url):
    with pytest.raises(ValueError): resources.local_url(url)
