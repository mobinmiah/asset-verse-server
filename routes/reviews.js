// Register the reviews API endpoints using shared application dependencies.
function registerReviewRoutes(context) {
    const { app, usersCollection, reviewsCollection, verifyToken, verifyReviewSubmitter } = context;
        app.get("/reviews", async (req, res) => {
            try {
                const cursor = reviewsCollection.find();
                const result = await cursor.toArray();
                res.status(200).send(result);
            } catch (error) {
                console.error("Error fetching reviews:", error);
                res.status(500).send({ message: "Failed to fetch reviews" });
            }
        });

        app.post("/reviews", verifyToken, verifyReviewSubmitter, async (req, res) => {
            try {
                const { content, rating } = req.body || {};
                const reviewContent = typeof content === 'string' ? content.trim() : '';
                const reviewRating = Number(rating);
                if (reviewContent.length < 10 || reviewContent.length > 2000 || !Number.isInteger(reviewRating) || reviewRating < 1 || reviewRating > 5) {
                    return res.status(400).send({ message: 'Review text must be 10-2000 characters and rating must be from 1 to 5' });
                }
                const profile = await usersCollection.findOne(
                    { email: req.decoded.email, role: req.accountRole, status: 'active' },
                    { projection: { name: 1, photo: 1, companyLogo: 1, companyName: 1, affiliations: 1 } }
                );
                if (!profile?.name) return res.status(403).send({ message: 'An active profile is required to submit a review' });
                const company = profile.companyName || profile.affiliations?.[0]?.companyName;
                if (!company) return res.status(400).send({ message: 'Add company information to your profile before submitting a review' });

                const newReview = {
                    name: profile.name,
                    role: req.accountRole,
                    company,
                    image: profile.photo || profile.companyLogo || '',
                    content: reviewContent,
                    rating: reviewRating,
                    createdAt: new Date()
                };

                const result = await reviewsCollection.insertOne(newReview);

                res.status(201).send({
                    message: "Review added successfully",
                    reviewId: result.insertedId,
                });
            } catch (error) {
                console.error("Error adding review:", error);
                res.status(500).send({ message: "Failed to add review" });
            }
        });

        // await client.db("admin").command({ ping: 1 });
        // console.log("Pinged your deployment. You successfully connected to MongoDB!");

}

module.exports = { registerReviewRoutes };