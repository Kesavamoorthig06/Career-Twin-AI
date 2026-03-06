def generate_report(eye_data: dict, speech_data: dict) -> dict:
    return {
        "Eye Contact": f"{eye_data['eye_contact_percent']}%",
        "Filler Words": speech_data["filler_count"],
        "WPM": speech_data["words_per_minute"],
        "Transcript": speech_data["transcript"],
    }
