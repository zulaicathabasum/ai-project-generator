async function generateIdea() {

  const skills = document.getElementById("skills").value.trim();
  const domain = document.getElementById("domain").value.trim();
  const difficulty = document.getElementById("difficulty").value.trim();
  const duration = document.getElementById("duration").value.trim();

  const resultDiv = document.getElementById("result");

  if (!skills || !domain || !difficulty || !duration) {
    resultDiv.innerHTML = `
      <div class="result-card">
        <h3>Error</h3>
        <p>Please fill all fields.</p>
      </div>
    `;
    return;
  }

  resultDiv.innerHTML = `
    <div class="result-card">
      <h3>Generating AI Project Idea...</h3>
    </div>
  `;

  try {

    const response = await fetch("http://localhost:5000/generate", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        skills,
        domain,
        difficulty,
        duration
      })
    });

    let data;

    try {
      data = await response.json();
    } catch {
      throw new Error("Invalid response from server");
    }

    if (!response.ok) {
      throw new Error(data.error || "Server Error");
    }

    resultDiv.innerHTML = `
      <div class="result-card">
        ${data.idea.replace(/\n/g, "<br>")}
      </div>
    `;

  } catch (error) {

    console.error(error);

    resultDiv.innerHTML = `
      <div class="result-card">
        <h3>Error</h3>
        <p>${error.message || "Something went wrong"}</p>
      </div>
    `;
  }
}