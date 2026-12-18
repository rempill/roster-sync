import re
import unicodedata


def normalized_name(value: str) -> str:
    value = unicodedata.normalize("NFKC", value).casefold()
    value = "".join(char for char in unicodedata.normalize("NFKD", value) if not unicodedata.combining(char))
    return re.sub(r"\s+", " ", value).strip()


SKILL_GROUPS = {
    "react": ("react.js", "reactjs", "react js"),
    "javascript": ("js", "java script", "ecmascript"),
    "typescript": ("ts", "type script"),
    "node.js": ("nodejs", "node js"),
    "next.js": ("nextjs", "next js"),
    "vue": ("vue.js", "vuejs", "vue js"),
    "angular": ("angular 2+",),
    "python": ("py",),
    "postgresql": ("postgres", "postgre sql", "postgre-sql"),
    "mongodb": ("mongo", "mongo db"),
    "mysql": ("my sql",),
    "c++": ("cpp", "c plus plus"),
    "c#": ("csharp", "c sharp", "c-sharp"),
    ".net": ("dotnet", "dot net"),
    "go": ("golang", "go lang"),
    "html": ("html5", "html 5"),
    "css": ("css3", "css 3"),
    "tailwind css": ("tailwind", "tailwindcss"),
    "express": ("express.js", "expressjs", "express js"),
    "nestjs": ("nest.js", "nest js"),
    "spring boot": ("springboot",),
    "scikit-learn": ("sklearn", "scikit learn"),
    "pytorch": ("py torch",),
    "tensorflow": ("tensor flow",),
    "machine learning": ("ml", "invatare automata"),
    "artificial intelligence": ("ai", "inteligenta artificiala"),
    "frontend": ("front-end", "front end", "frontend development", "front-end development"),
    "backend": ("back-end", "back end", "backend development", "back-end development"),
    "fullstack": ("full-stack", "full stack", "fullstack development", "full-stack development"),
    "ux": ("user experience", "ux design", "user experience design"),
    "ui": ("user interface", "ui design", "user interface design"),
    "software testing": ("testare software",),
    "databases": ("baze de date", "database"),
    "data analysis": ("analiza datelor",),
    "project management": ("management de proiect",),
    "aws": ("amazon web services",),
    "google cloud": ("gcp", "google cloud platform"),
    "azure": ("microsoft azure",),
    "kubernetes": ("k8s",),
    "rest api": ("restful api", "rest apis", "restful apis"),
}
ALIASES = {normalized_name(alias): canonical for canonical, aliases in SKILL_GROUPS.items() for alias in (canonical, *aliases)}


def canonical_skill(value: str) -> str:
    name = normalized_name(value)
    return ALIASES.get(name, name)


def skill_set(values: list[str]) -> set[str]:
    return {name for value in values if (name := canonical_skill(value))}
