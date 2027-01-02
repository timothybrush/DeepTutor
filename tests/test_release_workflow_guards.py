"""Contract tests for release-tag gating in publish workflows."""

from __future__ import annotations

import os
from pathlib import Path
import subprocess
import sys

import pytest
import yaml

REPOSITORY_ROOT = Path(__file__).resolve().parents[1]
RELEASE_WORKFLOWS = {
    "docker": (
        REPOSITORY_ROOT / ".github" / "workflows" / "docker-release.yml",
        "build-and-push",
    ),
    "pypi": (
        REPOSITORY_ROOT / ".github" / "workflows" / "pypi-release.yml",
        "build-and-publish",
    ),
}


def _workflow(publication: str) -> tuple[dict, str]:
    workflow_path, publish_job_name = RELEASE_WORKFLOWS[publication]
    with workflow_path.open(encoding="utf-8") as file:
        return yaml.safe_load(file), publish_job_name


def _validator_script(publication: str) -> str:
    document, _ = _workflow(publication)
    validator = document["jobs"]["validate-release-tag"]
    return validator["steps"][0]["run"]


def _run_validator(publication: str, tag: str, tmp_path: Path) -> subprocess.CompletedProcess[str]:
    output = tmp_path / f"{publication}-output.txt"
    return subprocess.run(
        [sys.executable, "-c", _validator_script(publication)],
        env={
            "RELEASE_TAG": tag,
            "GITHUB_OUTPUT": str(output),
            "PATH": os.environ["PATH"],
        },
        capture_output=True,
        text=True,
        check=False,
    )


@pytest.mark.parametrize("publication", RELEASE_WORKFLOWS)
def test_non_version_release_tags_skip_publication(publication: str) -> None:
    document, publish_job_name = _workflow(publication)
    validator = document["jobs"]["validate-release-tag"]

    tag_expression = (
        "inputs.tag || github.event.release.tag_name"
        if publication == "pypi"
        else "github.event.release.tag_name"
    )
    assert validator["if"] == f"startsWith({tag_expression}, 'v')"
    assert document["jobs"][publish_job_name]["needs"] == "validate-release-tag"


@pytest.mark.parametrize(
    ("publication", "tag"),
    [
        ("docker", "v1.2.3"),
        ("docker", "v1.2.3rc1"),
        ("docker", "v1.2.3+build.1"),
        ("pypi", "v1.2.3"),
        ("pypi", "v1.2.3rc1"),
        ("pypi", "v1.2.3+build.1"),
    ],
)
def test_version_release_tags_pass_the_guard(publication: str, tag: str, tmp_path: Path) -> None:
    result = _run_validator(publication, tag, tmp_path)

    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize(
    ("publication", "tag"),
    [
        ("docker", "vmain"),
        ("docker", "v1.2"),
        ("docker", "v1.2.x"),
        ("docker", "v01.2.3"),
        ("docker", "v1.2.3+"),
        ("docker", "v1.2.3...."),
        ("pypi", "vmain"),
        ("pypi", "v1.2"),
        ("pypi", "v1.2.x"),
        ("pypi", "v01.2.3"),
        ("pypi", "v1.2.3+"),
        ("pypi", "v1.2.3...."),
    ],
)
def test_malformed_version_tags_fail_the_guard(publication: str, tag: str, tmp_path: Path) -> None:
    result = _run_validator(publication, tag, tmp_path)

    assert result.returncode != 0
    assert repr(tag) in result.stderr


def test_docker_uses_validated_tag_and_stable_latest_only(tmp_path: Path) -> None:
    result = _run_validator("docker", "v1.2.3+build.1", tmp_path)
    assert result.returncode == 0, result.stderr
    assert (tmp_path / "docker-output.txt").read_text() == (
        "image_tag=1.2.3-build.1\nis_stable=false\n"
    )

    document, _ = _workflow("docker")
    metadata = next(
        step for step in document["jobs"]["build-and-push"]["steps"] if step.get("id") == "meta"
    )
    tags = metadata["with"]["tags"]
    assert "needs.validate-release-tag.outputs.image_tag" in tags
    assert "github.event.release.prerelease == false" in tags
    assert "needs.validate-release-tag.outputs.is_stable == 'true'" in tags


def test_pypi_stages_first_publication_before_modules_and_core(tmp_path: Path) -> None:
    document, job = _workflow("pypi")
    steps = document["jobs"][job]["steps"]
    staging = next(step for step in steps if step["name"] == "Stage wheels in publication order")
    uploads = [step for step in steps if "gh-action-pypi-publish" in step.get("uses", "")]
    assert steps.index(staging) < steps.index(uploads[0])
    assert all(step["if"] == "${{ !inputs.bootstrap }}" for step in [staging, *uploads])
    assert all(step["with"]["skip-existing"] == "${{ inputs.resume || false }}" for step in uploads)

    packages = tmp_path / "dist/deeptutor"
    packages.mkdir(parents=True)
    expected = ["deeptutor_math_verify", "deeptutor_web", "deeptutor"]
    for name in expected:
        (packages / f"{name}-1.8.1-py3-none-any.whl").touch()
    subprocess.run(["bash", "-c", staging["run"]], cwd=tmp_path, check=True)
    for step, name in zip(uploads, expected, strict=True):
        folder = tmp_path / step["with"]["packages-dir"]
        assert [p.name for p in folder.iterdir()] == [f"{name}-1.8.1-py3-none-any.whl"]
