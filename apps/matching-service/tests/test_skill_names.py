import unittest
from fastapi.testclient import TestClient
from main import app
from skill_names import canonical_skill, skill_set


class SkillNameTests(unittest.TestCase):
    def test_equivalent_names(self):
        groups = [
            ["React", " React.js ", "REACTJS", "react js"],
            ["JavaScript", "JS", "ECMAScript"],
            ["TypeScript", "ts"],
            ["Node.js", "nodejs", "Node JS"],
            ["PostgreSQL", "postgres"],
            ["C++", "cpp"],
            ["C#", "CSharp", "c sharp"],
            ["Machine Learning", "ML", "invatare automata"],
            ["Frontend", "front-end", "front end"],
            ["UX", "user experience design"],
            ["AWS", "Amazon Web Services"],
        ]
        for values in groups:
            with self.subTest(values=values):
                self.assertEqual(len(skill_set(values)), 1)

    def test_distinct_technologies_remain_distinct(self):
        for left, right in [("Java", "JavaScript"), ("C", "C++"), ("C++", "C#"), ("React", "React Native"), ("Angular", "AngularJS"), ("SQL", "PostgreSQL"), ("UX", "UI"), ("Python", "PyTorch"), ("Git", "GitHub"), ("Next.js", "NestJS")]:
            with self.subTest(left=left, right=right):
                self.assertNotEqual(canonical_skill(left), canonical_skill(right))

    def test_unicode_spacing_accents_and_empty_values(self):
        self.assertEqual(canonical_skill("  Project\t Management "), "project management")
        self.assertEqual(canonical_skill("\uff32\uff45\uff41\uff43\uff54"), "react")
        self.assertEqual(canonical_skill("\u00eenv\u0103\u021bare automat\u0103"), "machine learning")
        self.assertEqual(skill_set(["", "  "]), set())
        self.assertEqual(canonical_skill("Custom Skill"), "custom skill")

    def test_ranking_uses_aliases_for_coverage_and_both_gap_lists(self):
        client = TestClient(app)
        profile = {"id": "candidate", "skills": ["React.js", "JS", "reactjs"], "ambition": 8, "availability": [1] * 336}
        member = {**profile, "id": "owner", "skills": ["postgres"]}
        team = {"id": "team", "members": [member], "requiredSkills": ["React", "JavaScript", "PostgreSQL", "React.js"], "capacity": 3}
        result = client.post("/rank", json={"profile": profile, "teams": [team]}).json()[0]
        self.assertEqual(result["components"]["skills"], 100)
        self.assertEqual(result["score"], 100)
        self.assertEqual(result["addedSkills"], ["javascript", "react"])
        self.assertEqual(result["candidateMissingSkills"], ["postgresql"])
        self.assertEqual(result["missingSkills"], [])
        candidate = client.post("/candidates", json={"team": team, "candidates": [profile]}).json()[0]
        self.assertEqual(candidate["score"], result["score"])
        self.assertEqual(candidate["candidateMissingSkills"], ["postgresql"])

    def test_duplicates_do_not_inflate_coverage_and_near_names_do_not_match(self):
        client = TestClient(app)
        profile = {"id": "candidate", "skills": ["JS", "JavaScript", "React Native"], "ambition": 8, "availability": [1] * 336}
        team = {"id": "team", "members": [], "requiredSkills": ["React", "JavaScript", "Java", "js"], "capacity": 3}
        result = client.post("/rank", json={"profile": profile, "teams": [team]}).json()[0]
        self.assertEqual(result["components"]["skills"], 33.3)
        self.assertEqual(result["missingSkills"], ["java", "react"])


if __name__ == "__main__":
    unittest.main()
