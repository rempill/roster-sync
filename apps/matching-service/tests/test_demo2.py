import unittest
from fastapi.testclient import TestClient
from main import app


class Demo2MatchingTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app)
        self.profile = {"id": "candidate", "skills": [" React "], "ambition": 8, "availability": [1] * 336}
        self.member = {"id": "owner", "skills": ["PYTHON"], "ambition": 8, "availability": [1] * 336}
        self.team = {"id": "project", "members": [self.member], "requiredSkills": ["react", "python", "Rust"], "capacity": 3}

    def test_candidate_contribution_and_explanations(self):
        result = self.client.post("/rank", json={"profile": self.profile, "teams": [self.team]}).json()[0]
        self.assertEqual(result["addedSkills"], ["react"])
        self.assertEqual(result["missingSkills"], ["rust"])
        self.assertEqual(result["candidateMissingSkills"], ["python", "rust"])
        self.assertTrue(all(isinstance(reason, str) and reason for reason in result["reasons"]))
        self.assertAlmostEqual(result["components"]["skills"], 66.7)

    def test_candidate_gap_stays_visible_when_teammate_covers_it(self):
        team = {**self.team, "requiredSkills": ["React", "Python"]}
        result = self.client.post("/rank", json={"profile": self.profile, "teams": [team]}).json()[0]
        self.assertEqual(result["candidateMissingSkills"], ["python"])
        self.assertEqual(result["missingSkills"], [])
        self.assertEqual(result["addedSkills"], ["react"])

    def test_candidate_with_all_skills_has_no_personal_gaps(self):
        profile = {**self.profile, "skills": ["React", "Python", "Rust"]}
        result = self.client.post("/rank", json={"profile": profile, "teams": [self.team]}).json()[0]
        self.assertEqual(result["candidateMissingSkills"], [])
        self.assertEqual(result["missingSkills"], [])

    def test_optional_minimum_hours_and_validation(self):
        team = {**self.team, "members": [{**self.member, "availability": [1] * 3 + [0] * 333}]}
        self.assertEqual(len(self.client.post("/rank", json={"profile": self.profile, "teams": [team]}).json()), 1)
        self.assertEqual(self.client.post("/rank", json={"profile": self.profile, "teams": [team], "minCommonHours": 2}).json(), [])
        self.assertEqual(self.client.post("/rank", json={"profile": self.profile, "teams": [], "minCommonHours": -1}).status_code, 422)

    def test_windows_do_not_bridge_midnight(self):
        availability = [0] * 336
        availability[47] = availability[48] = 1
        result = self.client.post("/rank", json={"profile": self.profile, "teams": [{**self.team, "members": [{**self.member, "availability": availability}]}]}).json()[0]
        self.assertEqual(len(result["commonWindows"]), 2)
        self.assertEqual(result["longestWindowHours"], 0.5)

    def test_candidates_exclude_members_and_full_teams(self):
        payload = {"team": self.team, "candidates": [self.member, self.profile]}
        result = self.client.post("/candidates", json=payload)
        self.assertEqual(result.status_code, 200)
        self.assertEqual([item["candidateId"] for item in result.json()], ["candidate"])
        payload["team"] = {**self.team, "capacity": 2, "members": [self.member, {**self.member, "id": "other"}]}
        self.assertEqual(self.client.post("/candidates", json=payload).json(), [])

    def test_boolean_and_fractional_slots_are_rejected(self):
        for invalid in [True, 0.5]:
            profile = {**self.profile, "availability": [invalid] + [1] * 335}
            self.assertEqual(self.client.post("/rank", json={"profile": profile, "teams": []}).status_code, 422)

    def test_no_overlap_has_an_explicit_warning(self):
        team = {**self.team, "members": [{**self.member, "availability": [0] * 336}]}
        result = self.client.post("/rank", json={"profile": self.profile, "teams": [team]}).json()[0]
        self.assertEqual(result["commonHours"], 0)
        self.assertIn("No shared availability", result["reasons"][0])


if __name__ == "__main__":
    unittest.main()
