from fastapi import FastAPI

app = FastAPI(title="ProjectX Python Service")


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
