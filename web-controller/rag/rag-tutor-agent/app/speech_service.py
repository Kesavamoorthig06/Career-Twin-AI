import os
from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(BASE_DIR, ".."))
load_dotenv(os.path.join(PROJECT_ROOT, ".env"))


def _load_speech_sdk():
    try:
        import azure.cognitiveservices.speech as speechsdk
        return speechsdk
    except ImportError as exc:
        raise RuntimeError(
            "Azure Speech SDK is not installed. Install 'azure-cognitiveservices-speech'."
        ) from exc


def _speech_config():
    speech_key = os.getenv("AZURE_SPEECH_KEY")
    speech_region = os.getenv("AZURE_SPEECH_REGION")

    if not speech_key or not speech_region:
        raise RuntimeError(
            "AZURE_SPEECH_KEY and AZURE_SPEECH_REGION must be set in .env"
        )

    speechsdk = _load_speech_sdk()
    config = speechsdk.SpeechConfig(subscription=speech_key, region=speech_region)
    config.speech_synthesis_voice_name = os.getenv(
        "AZURE_SPEECH_VOICE", "en-US-AriaNeural"
    )
    return speechsdk, config


def speech_to_text_from_file(audio_file_path: str) -> str:
    speechsdk, config = _speech_config()
    audio_config = speechsdk.audio.AudioConfig(filename=audio_file_path)
    recognizer = speechsdk.SpeechRecognizer(speech_config=config, audio_config=audio_config)
    result = recognizer.recognize_once_async().get()

    if result.reason == speechsdk.ResultReason.RecognizedSpeech:
        return result.text

    if result.reason == speechsdk.ResultReason.NoMatch:
        raise RuntimeError("No speech recognized from the provided audio.")

    details = result.cancellation_details
    raise RuntimeError(
        f"Speech recognition canceled: {details.reason}. {details.error_details}"
    )


def text_to_speech_wav_bytes(text: str) -> bytes:
    speechsdk, config = _speech_config()

    if not text.strip():
        raise RuntimeError("Text for synthesis cannot be empty.")

    synthesizer = speechsdk.SpeechSynthesizer(
        speech_config=config,
        audio_config=None,
    )

    result = synthesizer.speak_text_async(text).get()

    if result.reason != speechsdk.ResultReason.SynthesizingAudioCompleted:
        details = result.cancellation_details
        raise RuntimeError(
            f"Speech synthesis failed: {details.reason}. {details.error_details}"
        )

    audio_data = result.audio_data
    if not audio_data:
        raise RuntimeError("Speech synthesis returned empty audio data.")

    return bytes(audio_data)
