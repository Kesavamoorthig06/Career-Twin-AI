import os

import weaviate
from dotenv import load_dotenv
from weaviate.classes.config import DataType, Property
from weaviate.classes.init import Auth

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(BASE_DIR, ".."))
load_dotenv(os.path.join(PROJECT_ROOT, ".env"))


def get_weaviate_client():
	weaviate_url = os.environ["WEAVIATE_URL"].strip()
	if weaviate_url and not weaviate_url.startswith(("http://", "https://")):
		weaviate_url = f"https://{weaviate_url}"
	weaviate_api_key = os.environ["WEAVIATE_API_KEY"]

	client = weaviate.connect_to_weaviate_cloud(
		cluster_url=weaviate_url,
		auth_credentials=Auth.api_key(weaviate_api_key),
	)

	if not client.is_ready():
		client.close()
		raise ConnectionError("Weaviate is not ready. Check WEAVIATE_URL and WEAVIATE_API_KEY.")

	if not client.collections.exists("DocumentChunk"):
		client.collections.create(
			name="DocumentChunk",
			properties=[Property(name="content", data_type=DataType.TEXT)],
		)

	if not client.collections.exists("SessionState"):
		client.collections.create(
			name="SessionState",
			properties=[
				Property(name="payload", data_type=DataType.TEXT),
				Property(name="updated_at", data_type=DataType.NUMBER),
			],
		)

	return client
